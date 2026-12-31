import { createClient } from '@supabase/supabase-js';

import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate } from '../../_shared/auth.ts';
import { refuseDelete, getCrmScope, narrowScope, scopeAllows, rowInScope, isUuid, type CrmScope } from './_scope.ts';
import { pickContactFields, stripContactCommercialTerms, escapeLike, parseIdsParam, quoteOrValue, MAX_FILTER_IDS } from './contacts-api-handler.ts';
import { noteMatchedTargetIds } from './_noteSearch.ts';
import { emitFlowEvent } from '../../_shared/flow-events.ts';
import { runInBackground } from '../../_shared/background.ts';
import { foldForSearch } from '../../_shared/searchFold.ts';
import { transliterateGreek } from '../../_shared/crm/greekTransliteration.generated.ts';
// Generated mirror of src/services/crm/vatNormalize.ts — the receipt key (#353 CRM-7).
import { normalizeVat, vatReceiptKey } from '../../_shared/crm/vatNormalize.generated.ts';
import { guardDuplicateParty } from './_partyDedupe.ts';
import { fetchTextGuarded } from '../../_shared/fetch-image.ts';
import { toVatPrefix } from '../../_shared/vatCountries.generated.ts';
import { canReplace, type FieldSource } from '../../_shared/crm/identityCheck.ts';
import { customFieldsForUser } from '../../_shared/custom-fields-surface.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const supabase = createClient(supabaseUrl, supabaseServiceKey);

/**
 * Columns a client may write on create/update. Single source of truth so POST and PATCH
 * stay in sync (a prior bug let PATCH persist VAT/tax fields that POST silently dropped, so a
 * company created with a VAT number lost it). Includes the ΑΑΔΕ-enrichment columns the
 * CompanyDetailPage adopts from a lookup so a brand-new Greek business persists its details
 * on first Save without a second round trip.
 */
const COMPANY_WRITABLE_COLUMNS = [
  'name', 'website', 'industry', 'employee_count', 'annual_revenue',
  'custom_fields', // #290 — validated per key by trg_validate_custom_fields_*
  'email', 'phone', 'address', 'city', 'state', 'postal_code', 'country', 'notes',
  'linkedin', 'twitter', 'facebook', 'description',
  'is_supplier', 'is_customer', 'discount_percent', 'discount_notes', 'credit_limit',
  'factory_names', // supplier↔factory pin (ingested metadata.factory_name values)
  'supplier_type', 'supply_relationship', 'is_manufacturer', 'own_brands', 'brands_carried',
  'warranty_months', // Cover this brand gives; null = the workspace's standard
  'user_level_key', // Pricing level
  'prices_vat_inclusive', // Show this customer gross (VAT-incl) prices

  // Commercial depth: segmentation, ΜΥΦ inclusion, on-invoice VAT-exemption
  // reason, and a separate billing identity (consumed by partyFromCrm at issue).
  'contact_group', 'include_in_myf', 'vat_exemption_reason',
  'billing_name', 'billing_vat', 'billing_tax_office', 'billing_street',
  'billing_street_number', 'billing_postal_code', 'billing_city', 'billing_country_code',
  // Tax / VAT identity
  'vat_number', 'country_code', 'tax_office', 'profession', 'street', 'street_number',
  // VIES / ΑΑΔΕ verification (mirrors the myaade-rgwspublic2 / vies-validate write set)
  'vat_validated', 'vat_validated_at', 'vat_validated_name', 'vat_validated_address', 'vat_validation_source',
  // ΑΑΔΕ structured enrichment
  'commercial_title', 'legal_status', 'kad_primary', 'kad_primary_description', 'kad_secondary',
  'business_start_date', 'aade_data', 'aade_data_at',
  // ΓΕΜΗ (GEMI) enrichment (mirrors the mygemi-opendata write set)
  'gemi_number', 'gemi_legal_form', 'gemi_status', 'gemi_data', 'gemi_data_at',
  // Normalized queryable ΚΑΔ (merged ΑΑΔΕ+ΓΕΜΗ)
  'kad_codes', 'kad_all',
] as const;

const OPERATOR_SOURCED_FIELDS = ['website', 'email', 'phone', 'industry', 'description'] as const;

function pickCompanyFields(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of COMPANY_WRITABLE_COLUMNS) {
    if (body[col] !== undefined) out[col] = body[col];
  }
  return out;
}

/** Fields that assert THIS SERVER verified a VAT number against a tax authority (#353 CRM-7). */
const SERVER_STAMPED_VAT_COLUMNS = ['vat_validated', 'vat_validated_at', 'vat_validation_source'] as const;

/** Commercial terms — who this customer pays and how much (#353 CRM-7). */
const COMMERCIAL_TERMS_COLUMNS = ['discount_percent', 'discount_notes', 'credit_limit', 'user_level_key'] as const;

/** The workspace roles permitted to move commercial terms. */
const COMMERCIAL_TERMS_ROLES = ['owner', 'admin'] as const;

async function callerMayWriteCommercialTerms(
  userId: string | null,
  workspaceId: string | undefined,
  scope: CrmScope,
): Promise<boolean> {
  // A platform operator and a service-role/admin-secret caller act across tenants by design —
  // that is what `isGlobalOperator` means, and server-to-server callers have no workspace role.
  if (scope.isGlobalOperator) return true;
  if (!userId || !workspaceId) return false;
  const { data } = await supabase
    .from('workspace_members')
    .select('role')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .maybeSingle<{ role: string }>();
  return !!data && (COMMERCIAL_TERMS_ROLES as readonly string[]).includes(data.role);
}

/**
 * Remove everything the client is not allowed to assert, and say what was dropped.
 *
 * Silent stripping on purpose for the VAT flags — a client that sends them is following the old
 * contract, not attacking, and a 400 would break the identity-lookup save. The commercial-terms
 * drop IS logged, because it is a permission decision somebody may need to explain.
 */
async function stripServerStampedFields(
  fields: Record<string, unknown>,
  userId: string | null,
  workspaceId: string | undefined,
  scope: CrmScope,
): Promise<Record<string, unknown>> {
  const out = { ...fields };
  for (const col of SERVER_STAMPED_VAT_COLUMNS) delete out[col];

  const attempted = COMMERCIAL_TERMS_COLUMNS.filter((c) => out[c] !== undefined);
  if (attempted.length > 0 && !(await callerMayWriteCommercialTerms(userId, workspaceId, scope))) {
    for (const col of attempted) delete out[col];
    console.warn(
      `[crm-companies-api] dropped commercial terms (${attempted.join(', ')}) — user ${userId} `
      + `is not an owner/admin of workspace ${workspaceId}`,
    );
  }
  return out;
}

/**
 * Stamp the VAT verification flags from a receipt this server wrote (#353 CRM-7).
 *
 * Returns the columns to merge into the write, or `{}` when there is no fresh receipt — in which
 * case the row simply stays unverified, which is the honest answer.
 *
 * ONE HOUR, not the receipt table's 24. The table's TTL is a cleanup bound; this is the TRUST
 * window, and it is applied on the read so that shortening it later cannot be undone by a stale
 * row surviving somewhere. The real flow is look-up → review → save, which is seconds to minutes.
 */
async function stampVatValidation(
  vatNumber: unknown,
  countryCode: unknown,
  workspaceId: string | undefined,
): Promise<Record<string, unknown>> {
  const key = vatReceiptKey(
    typeof countryCode === 'string' ? countryCode : null,
    typeof vatNumber === 'string' ? vatNumber : null,
  );
  if (!key || !workspaceId) return {};
  const { data } = await supabase
    .from('vat_validation_receipts')
    .select('source, validated_at')
    .eq('workspace_id', workspaceId)
    .eq('vat_norm', key)
    .gte('validated_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
    .maybeSingle<{ source: string; validated_at: string }>();
  if (!data) return {};
  return {
    vat_validated: true,
    vat_validated_at: data.validated_at,
    vat_validation_source: data.source,
  };
}

async function companyCountryCode(companyId: string): Promise<string | null> {
  const { data } = await supabase
    .from('crm_companies').select('country_code').eq('id', companyId)
    .maybeSingle<{ country_code: string | null }>();
  return data?.country_code ?? null;
}

/** Columns that clear a verification belonging to a number this update replaces. */
async function clearStaleVatValidation(companyId: string, vatNumber: unknown): Promise<Record<string, unknown>> {
  if (vatNumber === undefined) return {};
  const { data } = await supabase
    .from('crm_companies').select('vat_number').eq('id', companyId)
    .maybeSingle<{ vat_number: string | null }>();
  const next = normalizeVat(typeof vatNumber === 'string' ? vatNumber : null);
  if (!data || normalizeVat(data.vat_number) === next) return {};
  return {
    vat_validated: false, vat_validated_at: null, vat_validation_source: null,
    vat_validated_name: null, vat_validated_address: null,
  };
}

/** Verify a company id is reachable by the caller's workspace scope. */
const companyInScope = (companyId: string, scope: CrmScope) => rowInScope(supabase, 'crm_companies', companyId, scope);

/** companyInScope + the company's workspace_id, for the create-and-attach path: a contact
 * created from a company page belongs in THAT company's workspace, not whichever workspace
 * happens to be first in the caller's membership list. */
async function companyWorkspaceInScope(
  companyId: string,
  scope: import('./_scope.ts').CrmScope,
): Promise<string | null> {
  let q = supabase.from('crm_companies').select('workspace_id').eq('id', companyId);
  if (!scope.isGlobalOperator) {
    if (scope.workspaceIds.length === 0) return null;
    q = q.in('workspace_id', scope.workspaceIds);
  }
  const { data } = await q.maybeSingle<{ workspace_id: string }>();
  return data?.workspace_id ?? null;
}

// Mirror of companyInScope for contacts. The company↔contact link
// insert verified the company but NOT the contact, so a caller could attach another
// tenant's contact_id to their own company and then read that contact's PII via the
// nested crm_contacts join on GET /companies/{id}.
const contactInScope = (contactId: string, scope: CrmScope) => rowInScope(supabase, 'crm_contacts', contactId, scope);

/** The workspace a contact actually lives in, or null if it does not exist (#353 CRM-5). */
async function contactWorkspace(contactId: string): Promise<string | null> {
  const { data } = await supabase
    .from('crm_contacts').select('workspace_id').eq('id', contactId)
    .maybeSingle<{ workspace_id: string }>();
  return data?.workspace_id ?? null;
}

/**
 * CRM Companies API
 * Handles company management: create, list, update, delete
 *
 * Authentication:
 * - Secret key (apikey header): Full admin access
 * - User JWT (Authorization header): Requires admin/manager/factory role
 */
export async function handleCompanies(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Authenticate request
    const auth = await authenticate(req);
    if (!auth.success) {
      return new Response(
        JSON.stringify({ error: auth.error || 'Unauthorized' }),
        { status: 401, headers: corsHeaders },
      );
    }

    // `auth.userId`, never `auth.user.id`: only 'user' level sets `user`, and secret/api_key callers reach here.
    const userId = auth.userId;

    // Workspace scoping: the handler runs under the service role (RLS bypassed), so we
    // must constrain every read/write to the caller's member workspaces (mirrors the
    // is_workspace_member RLS on crm_companies). Global operators act across all tenants.
    const scope = await getCrmScope(supabase, auth);

    const url = new URL(req.url);
    const path = url.pathname.replace(/^(\/functions\/v1)?(\/crm-api)?\/companies/, '').split('/').filter(Boolean);
    const method = req.method;

    // POST /api/companies - Create company
    if (method === 'POST' && path.length === 0) {
      const body = await req.json();

      if (!body.name) {
        return new Response(
          JSON.stringify({ error: 'Company name is required' }),
          { status: 400, headers: corsHeaders },
        );
      }

      // Resolve the target workspace: an explicit body workspace_id must be in scope (any
      // workspace for a global operator). workspace_id is NOT NULL, so a caller that omits it
      // still needs a concrete home workspace.
      const requestedWs = (body.workspace_id as string | undefined) || undefined;
      if (requestedWs && !scopeAllows(scope, requestedWs)) {
        return new Response(
          JSON.stringify({ error: 'Not authorized for the requested workspace' }),
          { status: 403, headers: corsHeaders },
        );
      }
      const targetWs = requestedWs ?? (scope.workspaceIds.length === 1 ? scope.workspaceIds[0] : undefined);
      if (!targetWs) {
        return new Response(
          JSON.stringify({
            error: scope.workspaceIds.length > 1
              ? 'workspace_id is required: you belong to more than one workspace and a company must be filed in a named one.'
              : 'No workspace available to create this company in. Pass workspace_id.',
          }),
          { status: 400, headers: corsHeaders },
        );
      }

      // Commercial role: stated, or customer. `crm_companies.is_customer` used to DEFAULT TO
      // TRUE at the column, which meant every caller that set only `is_supplier` also got a
      // customer — a supplier added from the expenses inbox showed up in customer pickers and
      // the receivables aging. The column now defaults to false and the "said nothing -> it's a
      // customer" convention lives here instead, because only a request can be inspected for
      // whether it stated a role at all. A caller that names either flag is taken at its word.
      const companyFields = {
        ...(await stripServerStampedFields(pickCompanyFields(body), userId, targetWs, scope)),
        ...(await stampVatValidation(body.vat_number, body.country_code, targetWs)),
      };
      if (companyFields.is_customer === undefined && companyFields.is_supplier === undefined) {
        companyFields.is_customer = true;
      }

      // Server-side dedupe (#366 BU-3). The client probe in QuickAddCompanyDialog is a courtesy:
      // it is debounced, non-blocking and swallows its own errors, so Create could always win the
      // race. This is the guarantee — one query, on the same folded key, immediately before the
      // insert. `name_fold` is a generated column holding `crm_fold(name)`, so the match survives
      // Greek case and accents: "Καρέλης ΑΕ" finds the stored "ΚΑΡΕΛΗΣ ΑΕ", which plain `ilike`
      // on the raw column never did.
      const companyDuplicate = await guardDuplicateParty(
        supabase, 'crm_companies', targetWs, { name: body.name, vat: companyFields.vat_number as string | undefined },
        body.allow_duplicate === true, corsHeaders,
      );
      if (companyDuplicate) return companyDuplicate;

      const { data, error } = await supabase
        .from('crm_companies')
        .insert({
          ...companyFields,
          workspace_id: targetWs,
          created_by: auth.userId,
        })
        .select();

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      // Flows — new CRM company. Best-effort; never block the create.
      const created = data?.[0];
      if (created) {
        try {
          void runInBackground(emitFlowEvent('crm_company_created', {
            type: 'crm_company_created', workspace_id: targetWs, user_id: auth.userId,
            company_id: created.id, company_name: created.name, email: created.email ?? null,
            custom_fields: created.custom_fields ?? {},
            title: `New company: ${created.name}`,
            body: `${created.name} was added to your CRM.`,
            action_url: `/crm/companies/${created.id}`,
          }), 'crm-flow-event');
        } catch { /* best-effort */ }
      }
      return new Response(
        JSON.stringify({ data: data?.[0] }),
        { status: 201, headers: corsHeaders },
      );
    }

    // GET /api/companies - List companies with optional search
    if (method === 'GET' && path.length === 0) {
      const limit = parseInt(url.searchParams.get('limit') || '50');
      const offset = parseInt(url.searchParams.get('offset') || '0');
      const search = url.searchParams.get('search');
      // Server-side filters so the CRM list can be SERVER-paged instead of draining every
      // company into the browser to filter it there. NOTE: there is deliberately no
      // `status` param — crm_companies has no status column.
      const profession = url.searchParams.get('profession') || '';
      const kind = url.searchParams.get('kind') || ''; // client (=customer) | supplier | neither
      const ids = parseIdsParam(url);
      const listScope = narrowScope(scope, url.searchParams.get('workspace_id'));

      // Non-global callers with no membership see nothing.
      if (!listScope.isGlobalOperator && listScope.workspaceIds.length === 0) {
        return new Response(JSON.stringify({ data: [], count: 0 }), { status: 200, headers: corsHeaders });
      }

      // Present-but-empty `ids` = the caller's category/industry lookup matched nothing.
      // Short-circuit rather than fall through to an unfiltered query.
      if (ids !== null && ids.length === 0) {
        return new Response(JSON.stringify({ data: [], count: 0 }), { status: 200, headers: corsHeaders });
      }

      let query = supabase
        .from('crm_companies')
        .select('*', { count: 'exact' })
        .range(offset, offset + limit - 1)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true });

      if (!listScope.isGlobalOperator) {
        query = query.in('workspace_id', listScope.workspaceIds);
      }

      // Every filter below is ANDed ON TOP of the workspace clause above. None of them
      // may relax or replace it — a request param must never influence tenant scope.

      // Folded AND transliterated on both sides, so either alphabet finds either spelling.
      // A company whose CRM note matches is ORed in by id, with the term quoted.
      if (search) {
        const folded = foldForSearch(search);
        const safe = escapeLike(transliterateGreek(folded));
        const noteIds = await noteMatchedTargetIds(supabase, 'company', escapeLike(folded), listScope, MAX_FILTER_IDS);
        query = noteIds.length > 0
          ? query.or(`search_xscript.ilike.${quoteOrValue(`%${safe}%`)},id.in.(${noteIds.join(',')})`)
          : query.ilike('search_xscript', `%${safe}%`);
      }
      if (ids) query = query.in('id', ids);
      if (profession) query = query.eq('profession', profession);
      // `neither` uses IS NOT TRUE so NULL (never set) counts as "not a customer/supplier",
      // matching the client-side `!c.is_customer && !c.is_supplier` this replaces.
      if (kind === 'client') query = query.eq('is_customer', true);
      else if (kind === 'supplier') query = query.eq('is_supplier', true);
      else if (kind === 'neither') {
        query = query.not('is_customer', 'is', true).not('is_supplier', 'is', true);
      }

      const { data, error, count } = await query;

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      return new Response(
        JSON.stringify({ data, count: count || 0 }),
        { status: 200, headers: corsHeaders },
      );
    }

    // GET /api/companies/{id} - Get company with contacts
    if (method === 'GET' && path.length === 1) {
      const companyId = path[0];

      const { data, error } = await supabase
        .from('crm_companies')
        .select(`
          *,
          crm_company_contacts(
            id,
            contact_id,
            is_primary,
            notes,
            created_at,
            crm_contacts(
              id,
              name,
              email,
              phone,
              position,
              company
            )
          )
        `)
        .eq('id', companyId)
        .single();

      if (error || !data || !scopeAllows(scope, (data as { workspace_id?: string }).workspace_id)) {
        return new Response(
          JSON.stringify({ error: 'Company not found' }),
          { status: 404, headers: corsHeaders },
        );
      }

      // Flatten the attachments into the `contacts` shape the company page reads. Mirrors the
      // inverse flatten in contacts-api-handler's GET /contacts/{id}.
      const attachments = (data as { crm_company_contacts?: Array<{
        id: string; contact_id: string; is_primary: boolean;
        notes: string | null; created_at: string;
        crm_contacts?: {
          id: string; name: string; email: string | null; phone: string | null;
          position?: string | null;
        } | null;
      }> }).crm_company_contacts ?? [];
      const contacts = attachments.map((a) => ({
        relationship_id: a.id,
        contact_id: a.contact_id,
        contact_name: a.crm_contacts?.name ?? null,
        contact_email: a.crm_contacts?.email ?? null,
        contact_phone: a.crm_contacts?.phone ?? null,
        contact_position: a.crm_contacts?.position ?? null,
        is_primary: a.is_primary,
        notes: a.notes,
        created_at: a.created_at,
      }));
      delete (data as { crm_company_contacts?: unknown }).crm_company_contacts;
      (data as { contacts?: unknown }).contacts = contacts;
      (data as { custom_fields?: unknown }).custom_fields = await customFieldsForUser(
        supabase, userId, 'company', companyId, (data as { custom_fields?: unknown }).custom_fields);

      return new Response(
        JSON.stringify({ data }),
        { status: 200, headers: corsHeaders },
      );
    }

    if (method === 'POST' && path.length === 2 && path[1] === 'peppol-lookup') {
      const { data: company } = await supabase.from('crm_companies')
        .select('id, workspace_id, vat_number, country_code, billing_country_code').eq('id', path[0]).maybeSingle();
      if (!company || !scopeAllows(scope, company.workspace_id)) {
        return new Response(JSON.stringify({ error: 'Company not found' }), { status: 404, headers: corsHeaders });
      }
      const compact = String(company.vat_number ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!compact) {
        return new Response(JSON.stringify({ error: 'This company has no VAT number to look up.' }), { status: 400, headers: corsHeaders });
      }
      const query = /^[A-Z]{2}[0-9A-Z]/.test(compact) && !/^[0-9]/.test(compact)
        ? compact
        : `${toVatPrefix(company.billing_country_code || company.country_code || 'GR')}${compact}`;
      let found: { participant: string | null; acceptsInvoices: boolean } | null = null;
      try {
        const { text } = await fetchTextGuarded(
          `https://directory.peppol.eu/search/1.0/json?q=${encodeURIComponent(query)}&rpc=5`,
          { maxBytes: 512 * 1024, timeoutMs: 15_000, headers: { Accept: 'application/json' } },
        );
        const body = JSON.parse(text) as { matches?: Array<{ participantID?: { scheme?: string; value?: string }; docTypes?: Array<{ value?: string }> }> };
        const m = (body.matches ?? []).find((x) => x.participantID?.value);
        found = {
          participant: m ? `${m.participantID!.scheme}::${m.participantID!.value}` : null,
          acceptsInvoices: !!m?.docTypes?.some((d) => /Invoice-2::Invoice##.*poacc:billing:3\.0/.test(String(d.value ?? ''))),
        };
      } catch (e) {
        return new Response(JSON.stringify({ error: `The Peppol Directory could not be reached: ${e instanceof Error ? e.message : String(e)}` }), { status: 502, headers: corsHeaders });
      }
      const { error: upErr } = await supabase.from('crm_companies').update({
        peppol_participant_id: found.participant,
        peppol_accepts_invoices: found.participant ? found.acceptsInvoices : null,
        peppol_checked_at: new Date().toISOString(),
      }).eq('id', company.id);
      if (upErr) return new Response(JSON.stringify({ error: upErr.message }), { status: 500, headers: corsHeaders });
      return new Response(JSON.stringify({ data: { query, ...found } }), { status: 200, headers: corsHeaders });
    }

    // PATCH /api/companies/{id} - Update company
    if (method === 'PATCH' && path.length === 1) {
      const companyId = path[0];
      const body = await req.json();

      // The company's OWN workspace, not merely "somewhere in the caller's scope" — the
      // commercial-terms check and the VAT receipt lookup are both about this row's tenant.
      // `companyWorkspaceInScope` returns null when the caller cannot reach it, which is the
      // same 404 as a missing company.
      const updateWs = await companyWorkspaceInScope(companyId, scope);
      if (!updateWs) {
        return new Response(
          JSON.stringify({ error: 'Company not found' }),
          { status: 404, headers: corsHeaders },
        );
      }

      const updates: Record<string, unknown> = {
        ...(await clearStaleVatValidation(companyId, body.vat_number)),
        ...(await stripServerStampedFields(pickCompanyFields(body), userId, updateWs, scope)),
        // Re-stamped on every update that carries a VAT number, so changing the number cannot
        // leave the OLD number's verification standing beside it.
        ...(await stampVatValidation(body.vat_number, body.country_code ?? await companyCountryCode(companyId), updateWs)),
        updated_at: new Date().toISOString(),
      };
      // workspace_id is never reassignable through the writable-columns set; drop any
      // attempt so a row can't be moved to another tenant via PATCH.
      delete (updates as Record<string, unknown>).workspace_id;

      // A value a person changes here is theirs and is never replaced. The research flow may mark its own
      // writes `web_verified` (a downgrade only), so a confirmed web result stays correctable by an invoice.
      const touched = OPERATOR_SOURCED_FIELDS.filter((f) => f in updates);
      if (touched.length) {
        const { data: cur, error: curErr } = await supabase.from('crm_companies')
          .select(`field_sources, ${touched.join(', ')}`).eq('id', companyId).maybeSingle();
        if (curErr) throw curErr;
        const row = (cur ?? {}) as Record<string, unknown> & { field_sources?: Record<string, unknown> | null };
        const sources: Record<string, unknown> = { ...(row.field_sources ?? {}) };
        const at = new Date().toISOString();
        const hinted = (body?._sources ?? {}) as Record<string, unknown>;
        for (const f of touched) {
          if (hinted[f] !== 'web_verified') continue;
          const current = row[f];
          const blank = current === null || current === undefined || String(current).trim() === '';
          const prior = (sources[f] as { src?: FieldSource } | undefined)?.src;
          if (!blank && !canReplace(prior, 'web_verified')) delete updates[f];
        }
        const changed = touched.filter((f) => f in updates && (row[f] ?? null) !== (updates[f] ?? null));
        for (const f of changed) {
          sources[f] = hinted[f] === 'web_verified'
            ? { src: 'web_verified', by: 'research', at }
            : { src: 'operator', by: userId ?? 'api', at };
        }
        if (changed.length) updates.field_sources = sources;
      }

      const { data, error } = await supabase
        .from('crm_companies')
        .update(updates)
        .eq('id', companyId)
        .select();

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      return new Response(
        JSON.stringify({ data: data?.[0] }),
        { status: 200, headers: corsHeaders },
      );
    }

    // DELETE /api/companies/{id} - Delete company
    if (method === 'DELETE' && path.length === 1) {
      const companyId = path[0];

      const deleteWs = await companyWorkspaceInScope(companyId, scope);
      if (!deleteWs) {
        return new Response(
          JSON.stringify({ error: 'Company not found' }),
          { status: 404, headers: corsHeaders },
        );
      }
      const refused = await refuseDelete(supabase, auth, deleteWs);
      if (refused) return refused;

      // Capture the company name + its attached contacts BEFORE deleting — the
      // crm_company_contacts rows cascade away with the company, so we can't read
      // them afterwards. These feed the symmetric "Business deleted" activity that
      // closes the loop on each affected contact's timeline (mirrors the
      // company_attached / company_deleted pairing surfaced on the contact page).
      const { data: companyRow } = await supabase
        .from('crm_companies')
        .select('name, workspace_id')
        .eq('id', companyId)
        .maybeSingle();
      const { data: linkedContacts } = await supabase
        .from('crm_company_contacts')
        .select('contact_id')
        .eq('company_id', companyId);

      const { error } = await supabase
        .from('crm_companies')
        .delete()
        .eq('id', companyId);

      if (error) {
        if (error.code === '23503') {
          return new Response(
            JSON.stringify({ error: 'This company is on invoices, bills or other records that must keep their counterparty. It cannot be deleted.' }),
            { status: 409, headers: corsHeaders },
          );
        }
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      // Best-effort audit counter-event: never let a logging failure fail the delete.
      const contactIds = [...new Set((linkedContacts ?? []).map((r: { contact_id: string }) => r.contact_id).filter(Boolean))];
      if (contactIds.length > 0) {
        try {
          const companyName = (companyRow as { name?: string } | null)?.name ?? 'Company';
          const workspaceId = (companyRow as { workspace_id?: string } | null)?.workspace_id ?? null;
          // Audit trail for a DELETE, and deliberately non-fatal — the company is already gone.
          // But the catch below only sees a THROWN failure, and supabase-js resolves on an RLS
          // denial, so a rejected insert produced neither the rows nor the warning it exists to
          // print: the contacts silently lost any record of why the business vanished (#347).
          const { error: actErr } = await supabase.from('crm_activities').insert(
            contactIds.map((contactId) => ({
              target_kind: 'contact',
              target_id: contactId,
              activity_type: 'company_deleted',
              title: 'Business deleted',
              description: companyName,
              metadata: { company_id: companyId },
              actor_user_id: auth.userId,
              workspace_id: workspaceId,
            })),
          );
          if (actErr) throw actErr;
        } catch (e) {
          console.warn('[crm-companies-api] company_deleted activity log failed (non-fatal):', e);
        }
      }

      return new Response(
        JSON.stringify({ success: true }),
        { status: 200, headers: corsHeaders },
      );
    }

    // POST /api/companies/{id}/contacts - Attach a contact to a company.
    // Takes EITHER an existing `contact_id`, OR a `contact: {name, ...}` object to create
    // and attach in one request. The two-call client flow (create contact, then attach)
    // left an orphan contact — invisible on both pages — whenever the attach leg failed.
    if (method === 'POST' && path.length === 2 && path[1] === 'contacts') {
      const companyId = path[0];
      const body = await req.json();
      const { is_primary, notes } = body;
      // A title is the PERSON's: crm_contacts.position, nowhere else. Supplied-but-EMPTY clears
      // it, so presence decides, not truthiness. The retired `role` is not read as an alias — it
      // was per-relationship, and promoting one would rewrite that person's title everywhere.
      const positionGiven = typeof body.position === 'string';
      const position = positionGiven ? String(body.position).trim() : '';
      const newContact = body.contact as Record<string, unknown> | undefined;
      let contact_id = body.contact_id as string | undefined;

      // Validate ids up front so a malformed value returns a clear 400 rather than a
      // raw Postgres "invalid input syntax for type uuid" surfaced as an opaque error.
      if (!isUuid(companyId)) {
        return new Response(
          JSON.stringify({ error: 'Invalid company id' }),
          { status: 400, headers: corsHeaders },
        );
      }
      if (!contact_id && !newContact) {
        return new Response(
          JSON.stringify({ error: 'Either contact_id or contact is required' }),
          { status: 400, headers: corsHeaders },
        );
      }
      if (contact_id && !isUuid(contact_id)) {
        return new Response(
          JSON.stringify({ error: 'Invalid contact id' }),
          { status: 400, headers: corsHeaders },
        );
      }

      const companyWs = await companyWorkspaceInScope(companyId, scope);
      if (!companyWs) {
        return new Response(
          JSON.stringify({ error: 'Company not found' }),
          { status: 404, headers: corsHeaders },
        );
      }

      // Create-and-attach: the contact lands in the company's workspace, rolled back below if
      // the join insert fails, so the two writes succeed or fail together.
      let createdContactId: string | null = null;
      if (!contact_id) {
        const name = typeof newContact?.name === 'string' ? newContact.name.trim() : '';
        if (!name) {
          return new Response(
            JSON.stringify({ error: 'contact.name is required' }),
            { status: 400, headers: corsHeaders },
          );
        }
        // Same guarantee the company create has had since #366 BU-3. This branch is reached from
        // the "New Contact" tab on the company page, which is a create path that never passes
        // through a search — so the client-side "search before you create" convention does not
        // reach it, and it was the un-gated door into the contact book (#378 F2).
        const contactDuplicate = await guardDuplicateParty(
          supabase, 'crm_contacts', companyWs, { name, vat: newContact?.vat_number as string | undefined, email: newContact?.email as string | undefined },
          body.allow_duplicate === true, corsHeaders,
        );
        if (contactDuplicate) return contactDuplicate;

        const { data: created, error: createErr } = await supabase
          .from('crm_contacts')
          .insert({
            ...(await stripContactCommercialTerms(pickContactFields(newContact ?? {}), userId, companyWs, scope)),
            ...(positionGiven ? { position: position || null } : {}),
            name,
            workspace_id: companyWs,
            created_by: userId || 'system',
          })
          .select()
          .single();

        if (createErr || !created) {
          return new Response(
            JSON.stringify({ error: createErr?.message || 'Failed to create contact' }),
            { status: 400, headers: corsHeaders },
          );
        }
        contact_id = created.id;
        createdContactId = created.id;
      } else {
        /** SAME TENANT AS THE COMPANY, not merely somewhere in the caller's scope (#353 CRM-5). */
        const contactWs = await contactWorkspace(contact_id);
        if (!contactWs || contactWs !== companyWs) {
          return new Response(
            JSON.stringify({ error: 'Contact not found' }),
            { status: 404, headers: corsHeaders },
          );
        }
      }

      if (positionGiven && !createdContactId && contact_id) {
        const { data: current } = await supabase
          .from('crm_contacts').select('position').eq('id', contact_id).single();
        if ((current?.position ?? '') !== position) {
          const { error: titleErr } = await supabase
            .from('crm_contacts').update({ position: position || null }).eq('id', contact_id);
          if (titleErr) {
            return new Response(
              JSON.stringify({ error: `Could not save the position/title: ${titleErr.message}` }),
              { status: 400, headers: corsHeaders },
            );
          }
        }
      }

      const { data, error } = await supabase
        .from('crm_company_contacts')
        .insert({
          company_id: companyId,
          contact_id,
          is_primary: is_primary || false,
          notes,
        })
        .select();

      if (error) {
        // Compensating delete — without it a failed attach strands the contact we just
        // created with no company link and no way to reach it from the company page.
        if (createdContactId) {
          const { error: rollbackErr } = await supabase
            .from('crm_contacts').delete().eq('id', createdContactId);
          if (rollbackErr) {
            console.error(
              '[crm-companies-api] attach failed AND contact rollback failed — orphan contact',
              createdContactId, rollbackErr,
            );
          }
        }
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      // Flows — parity with POST /contacts, which emits this for every new contact.
      // Only after the attach commits, so a rolled-back create never fires an event.
      if (createdContactId) {
        try {
          const name = typeof newContact?.name === 'string' ? newContact.name.trim() : '';
          void runInBackground(emitFlowEvent('crm_contact_created', {
            type: 'crm_contact_created', workspace_id: companyWs, user_id: userId || undefined,
            contact_id: createdContactId, contact_name: name,
            email: (newContact?.email as string | undefined) ?? null,
            lead_source: (newContact?.lead_source as string | undefined) ?? null,
            lead_status: (newContact?.lead_status as string | undefined) ?? null,
            title: `New contact: ${name}`,
            body: `${name} was added to your CRM.`,
            action_url: `/crm/contacts/${createdContactId}`,
          }), 'crm-flow-event');
        } catch { /* best-effort */ }
      }

      return new Response(
        JSON.stringify({ data: data?.[0] }),
        { status: 201, headers: corsHeaders },
      );
    }

    // DELETE /api/companies/{companyId}/contacts/{relationshipId} - Detach contact
    if (method === 'DELETE' && path.length === 3 && path[1] === 'contacts') {
      const companyId = path[0];
      const relationshipId = path[2];

      if (!(await companyInScope(companyId, scope))) {
        return new Response(
          JSON.stringify({ error: 'Company not found' }),
          { status: 404, headers: corsHeaders },
        );
      }

      const { error } = await supabase
        .from('crm_company_contacts')
        .delete()
        .eq('id', relationshipId)
        .eq('company_id', companyId);

      if (error) {
        return new Response(
          JSON.stringify({ error: error.message }),
          { status: 400, headers: corsHeaders },
        );
      }

      return new Response(
        JSON.stringify({ success: true }),
        { status: 200, headers: corsHeaders },
      );
    }

    return new Response(
      JSON.stringify({ error: 'Not found' }),
      { status: 404, headers: corsHeaders },
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: corsHeaders },
    );
  }
}

