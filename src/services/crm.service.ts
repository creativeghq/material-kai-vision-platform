import { supabase } from '@/integrations/supabase/client';
import { isValidIban, normalizeIban } from '@/utils/iban';
import { resolveBank } from '@/config/bankVocabulary';
import { formatAddressOneLine, type AddressLike } from '@/utils/address';
import { edgeError } from '@/utils/edgeError';
import { noteRead, OFFLINE_MESSAGE, plainDbMessage } from '@/integrations/supabase/readFailures';
import type { EinvoiceReadOutcome } from '@/config/einvoiceReadOutcomes';

// Get Supabase URL — lazy to avoid crash at module load time
const getApiBase = (): string => {
  const url = process.env.SUPABASE_URL;
  if (!url) throw new Error('SUPABASE_URL is not defined');
  return url.replace(/\/$/, '') + '/functions/v1';
};

async function crmFetch(url: string, init: RequestInit): Promise<Response> {
  const isRead = (init.method ?? 'GET') === 'GET';
  const res = await fetch(url, init).catch(() => null);
  if (isRead) noteRead(url, !!res && res.status < 500);
  if (!res) return Response.json({ error: OFFLINE_MESSAGE }, { status: 599 });
  return isRead && res.status >= 500 ? Response.json({ error: plainDbMessage(res.status, undefined, '') }, { status: res.status }) : res;
}

/** Returns the active session access token, or throws if unauthenticated. */
async function getAuthToken(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');
  return session.access_token;
}

/**
 * CRM Service
 * Handles all CRM-related API calls
 */

// ============ Users Management ============

export const usersAPI = {
  async listUsers(limit = 50, offset = 0, search?: string) {
    const token = await getAuthToken();

    const params = new URLSearchParams({
      limit: limit.toString(),
      offset: offset.toString(),
      ...(search && { search }),
    });

    const response = await crmFetch(`${getApiBase()}/crm-api/users?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({} as { error?: string }));
      // Carry the STATUS on the error. A caller has to tell "you may not see this" (401/403)
      // from "this is broken" (5xx), and the message alone cannot say which — string-matching
      // it is how a permission state ended up rendered as a red destructive toast reading
      // "Access denied. Required roles: admin" on every /crm load for anyone who is not a
      // platform admin.
      const err = new Error(error.error || 'Failed to fetch users') as Error & { status?: number };
      err.status = response.status;
      throw err;
    }

    return response.json();
  },

  async accountTotals(): Promise<{ total: number; active: number; inactive: number }> {
    const { data, error } = await supabase.rpc('admin_platform_account_totals');
    if (error) throw error;
    const t = (data ?? {}) as { total?: number; active?: number; inactive?: number };
    return { total: Number(t.total ?? 0), active: Number(t.active ?? 0), inactive: Number(t.inactive ?? 0) };
  },

  async getUser(userId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/users/${userId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch user');
    }

    return response.json();
  },

  async updateUser(userId: string, updates: any) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/users/${userId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updates),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to update user');
    }

    return response.json();
  },

  async deleteUser(userId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/users/${userId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to delete user');
    }

    return response.json();
  },

};

// ============ Subscriptions & Credits ============

export const stripeAPI = {
  async createCheckoutSession(planId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(
      `${getApiBase()}/crm-api/stripe/subscriptions/create-checkout`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan_id: planId }),
      },
    );

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to create checkout session');
    }

    return response.json();
  },

  async purchaseCredits(packageId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(
      `${getApiBase()}/crm-api/stripe/credits/purchase`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ package_id: packageId }),
      },
    );

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to purchase credits');
    }

    return response.json();
  },

  async getSubscription() {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/stripe/subscriptions`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch subscription');
    }

    return response.json();
  },

  async getCredits() {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/stripe/credits`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch credits');
    }

    return response.json();
  },
};

// ============ CRM Contacts ============

/**
 * Server-side list filters shared by contacts + companies.
 *
 * These exist so the CRM list pages can be SERVER-paged: filtering in the browser
 * forced the page to drain every row first.
 */
export interface CrmListFilters {
  /** The workspace on screen. Absent, the list spans every workspace the caller is in. */
  workspaceId?: string | null;
  /** Free text: name/email (+ website for companies), ILIKE. */
  search?: string;
  profession?: string;
  /** Contacts only — crm_companies has no status column. */
  status?: string;
  /** Contacts only — funnel position (crm_contacts.lifecycle_stage). */
  lifecycleStage?: string;
  /** contacts: is_client/is_supplier · companies: is_customer/is_supplier. */
  kind?: 'client' | 'supplier' | 'neither';
  /**
   * Contacts only — attached-company filter, by NAME. Resolved server-side because a contact can
   * carry its company via the junction OR the legacy free-text `company` column; matching both
   * needs one query, which the client can't express.
   */
  companyName?: string;
  /**
   * Id allowlist for membership filters the client already resolved (category /
   * industry / attached company).
   *
   * `undefined` = no filter. An EMPTY ARRAY means "the membership lookup matched
   * nothing" and is sent as an explicit empty `ids=` param so the server returns an
   * empty page — dropping it would show everything exactly when the user filtered to none.
   */
  ids?: string[];
}

/** Append the shared filters onto a list request's query string. */
function appendCrmFilters(params: URLSearchParams, filters?: CrmListFilters) {
  if (!filters) return;
  if (filters.workspaceId) params.set('workspace_id', filters.workspaceId);
  if (filters.search) params.set('search', filters.search);
  if (filters.profession) params.set('profession', filters.profession);
  if (filters.lifecycleStage) params.set('lifecycle_stage', filters.lifecycleStage);
  if (filters.status) params.set('status', filters.status);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.companyName) params.set('company_name', filters.companyName);
  // Set even when empty — see the `ids` note above.
  if (filters.ids !== undefined) params.set('ids', filters.ids.join(','));
}

export const contactsAPI = {
  async createContact(contact: any) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(contact),
    });

    if (!response.ok) {
      // Same shape as `createCompany` — the contact endpoint refuses a duplicate too (#378 F2),
      // and flattening its 409 to a message string is what turns "we already have her" into a
      // dead end the user solves by adding a digit to the name.
      throw partyCreateError(await response.json(), 'Failed to create contact', 'duplicate_contact');
    }

    return response.json();
  },

  /** `filters` is optional so the existing positional (limit, offset) call sites keep working. */
  async listContacts(limit = 50, offset = 0, filters?: CrmListFilters) {
    const token = await getAuthToken();

    const params = new URLSearchParams({
      limit: limit.toString(),
      offset: offset.toString(),
    });
    appendCrmFilters(params, filters);

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch contacts');
    }

    return response.json();
  },

  async getContact(contactId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/${contactId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch contact');
    }

    return response.json();
  },

  async updateContact(contactId: string, updates: any) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/${contactId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updates),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to update contact');
    }

    return response.json();
  },

  async deleteContact(contactId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/${contactId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to delete contact');
    }

    return response.json();
  },

  // ============ User-Contact Linking ============

  async linkUserToContact(contactId: string, userId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/${contactId}/link-user`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userId }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to link user to contact');
    }

    return response.json();
  },

  async unlinkUserFromContact(contactId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/${contactId}/unlink-user`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to unlink user from contact');
    }

    return response.json();
  },

  async bulkLinkContacts(links: Array<{ contactId: string; userId: string }>) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/bulk-link`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ links }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to bulk link contacts');
    }

    return response.json();
  },

  async getContactByUserId(userId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/contacts/by-user/${userId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch contact by user ID');
    }

    return response.json();
  },
};

/**
 * What `createCompany` / `createContact` throw when crm-api refuses the create because the
 * workspace already holds a party under that (transliterated, folded) name. Carries the row it
 * found so the caller can offer it instead of just reporting a failure.
 *
 * One type for both kinds (#378 F2): the contact endpoint gained the same guarantee the company
 * endpoint has had since #366 BU-3, and a second near-identical error type is how the caller ends
 * up handling one of them and flattening the other into a toast.
 */
export interface CreatePartyError extends Error {
  code?: 'duplicate_company' | 'duplicate_contact';
  existing?: { id: string; name: string };
  /** `vat` is the same party; `name` may be a different one, which `allow_duplicate: true` overrides. */
  matchedOn?: 'vat' | 'email' | 'name';
  allowOverride?: boolean;
}

/** @deprecated Use {@link CreatePartyError}. Kept so existing importers keep compiling. */
export type CreateCompanyError = CreatePartyError;

/** Carry crm-api's structured duplicate refusal through, rather than flattening it to a string. */
function partyCreateError(
  payload: {
    error?: string; code?: string; existing?: { id?: unknown; name?: unknown };
    matched_on?: unknown; allow_override?: unknown;
  },
  fallback: string,
  expected: 'duplicate_company' | 'duplicate_contact',
): CreatePartyError {
  const err = new Error(payload.error || fallback) as CreatePartyError;
  if (payload.code === expected && payload.existing?.id) {
    err.code = expected;
    err.existing = { id: String(payload.existing.id), name: String(payload.existing.name ?? '') };
    if (payload.matched_on === 'vat' || payload.matched_on === 'email' || payload.matched_on === 'name') {
      err.matchedOn = payload.matched_on;
    }
    err.allowOverride = payload.allow_override === true;
  }
  return err;
}

// Companies API
export const companiesAPI = {
  async createCompany(company: any) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(company),
    });

    if (!response.ok) {
      // crm-api refuses a create whose folded name already exists in the workspace and returns
      // the row it found (#366 BU-3). Carry that through as structured data rather than flattening
      // it to a message string — the caller offers "use the existing one" instead of a dead end.
      throw partyCreateError(await response.json(), 'Failed to create company', 'duplicate_company');
    }

    return response.json();
  },

  /** `search` stays positional for the existing call sites; `filters` adds the rest
   *  (and `filters.search` wins when both are supplied). */
  async listCompanies(limit = 50, offset = 0, search?: string, filters?: CrmListFilters) {
    const token = await getAuthToken();

    const params = new URLSearchParams({
      limit: limit.toString(),
      offset: offset.toString(),
      ...(search && { search }),
    });
    appendCrmFilters(params, filters);

    const response = await crmFetch(`${getApiBase()}/crm-api/companies?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch companies');
    }

    return response.json();
  },

  async getCompany(companyId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to fetch company');
    }

    return response.json();
  },

  async updateCompany(companyId: string, updates: any) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updates),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to update company');
    }

    return response.json();
  },

  async deleteCompany(companyId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to delete company');
    }

    return response.json();
  },

  async attachContact(companyId: string, contactId: string, position?: string, isPrimary?: boolean, notes?: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}/contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contact_id: contactId,
        position,
        is_primary: isPrimary,
        notes,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to attach contact');
    }

    return response.json();
  },

  /**
   * Create a contact and attach it to the company in ONE request. The server rolls the
   * contact back if the attach fails, so this never strands an orphan contact the way
   * a client-side createContact() + attachContact() pair did. The new contact is created
   * in the company's workspace.
   */
  async createAndAttachContact(
    companyId: string,
    contact: { name: string; email?: string; phone?: string; position?: string },
    isPrimary?: boolean,
    notes?: string,
  ) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}/contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contact,
        is_primary: isPrimary,
        notes,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to create and attach contact');
    }

    return response.json();
  },

  async detachContact(companyId: string, relationshipId: string) {
    const token = await getAuthToken();

    const response = await crmFetch(`${getApiBase()}/crm-api/companies/${companyId}/contacts/${relationshipId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to detach contact');
    }

    return response.json();
  },
};

// ---------------------------------------------------------------------------
// Address sub-units (secondary / branch / ΑΑΔΕ establishment addresses)
// ---------------------------------------------------------------------------

/** A named secondary address attached to a CRM company or contact. */
export interface AddressUnit {
  id: string;
  workspace_id: string;
  company_id: string | null;
  contact_id: string | null;
  label: string;
  branch_number: number | null;
  address: string | null;
  street: string | null;
  street_number: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  country_code: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export type AddressUnitInput = Partial<
  Pick<
    AddressUnit,
    | 'label' | 'branch_number' | 'address' | 'street' | 'street_number'
    | 'city' | 'state' | 'postal_code' | 'country' | 'country_code' | 'is_default'
  >
>;

/**
 * Build a one-line human-readable summary of an address (unit or main).
 *
 * The derivation itself lives in `@/utils/address` — the same parts also have to
 * become a Google Maps query and a multi-line panel block, and three formatters
 * disagreeing about whether the street number comes before the street is exactly
 * how an address ends up rendered two ways on one screen. This stays exported
 * because a dozen call sites import it from here.
 */
export function formatAddressLine(a: AddressLike): string {
  return formatAddressOneLine(a);
}

export const addressUnitsAPI = {
  /**
   * List the sub-units of a company OR contact (pass exactly one id).
   * Read goes through the supabase client (table RLS = is_workspace_member), NOT the
   * crm-api edge function: that function gates address-units to admin/factory, which is
   * correct for writes but too strict for this read — the sub-unit picker is mounted in
   * the project/quote client flows used by non-admin workspace members, where the strict
   * gate produced a benign-but-noisy "Access denied" and hid the picker.
   */
  async list(parent: { companyId?: string; contactId?: string }): Promise<AddressUnit[]> {
    let query = (supabase as any).from('crm_address_units').select('*');
    if (parent.companyId) query = query.eq('company_id', parent.companyId);
    else if (parent.contactId) query = query.eq('contact_id', parent.contactId);
    else return [];

    const { data, error } = await query
      .order('is_default', { ascending: false })
      .order('branch_number', { ascending: true, nullsFirst: false });
    if (error) throw new Error(error.message || 'Failed to fetch address units');
    return (data ?? []) as AddressUnit[];
  },

  async create(
    parent: { companyId?: string; contactId?: string },
    unit: AddressUnitInput,
  ): Promise<AddressUnit> {
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/address-units`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...unit,
        company_id: parent.companyId,
        contact_id: parent.contactId,
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to create address unit');
    }
    return (await response.json()).data;
  },

  async update(id: string, unit: AddressUnitInput): Promise<AddressUnit> {
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/address-units/${id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(unit),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to update address unit');
    }
    return (await response.json()).data;
  },

  async remove(id: string): Promise<void> {
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/address-units/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to delete address unit');
    }
  },
};

// -------- Google Business Profile mirror --------

/**
 * What Google publishes about a counterparty. A MIRROR, deliberately kept beside our own
 * record rather than folded into it: Google's address and ours are two independent claims,
 * and seeing that they disagree is the entire point of having both.
 */
export interface GoogleBusinessProfile {
  id: string;
  workspace_id: string;
  company_id: string | null;
  contact_id: string | null;
  /** What we asked Google — so a wrong match is explainable rather than mysterious. */
  query: string;
  location_country_code: string | null;
  /**
   * `ok` a listing came back · `no_match` Google answered and nothing matched ·
   * `failed` we never got an answer. An absent row is a fourth state — never looked.
   * Rendering all four as "no rating" is the silent-zero shape.
   */
  fetch_status: 'ok' | 'no_match' | 'failed';
  source_error: string | null;
  place_id: string | null;
  cid: string | null;
  title: string | null;
  category: string | null;
  additional_categories: string[] | null;
  description: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  website: string | null;
  maps_url: string | null;
  rating: number | null;
  reviews_count: number | null;
  price_level: string | null;
  is_claimed: boolean | null;
  work_hours: Record<string, unknown> | null;
  attributes: Record<string, unknown> | null;
  main_image: string | null;
  total_photos: number | null;
  fetched_at: string;
}

export const googleBusinessAPI = {
  /**
   * The stored mirror for a party, plus the query we would search with. Free — reads only.
   * `null` data means nobody has looked yet, which the panel must say out loud rather than
   * rendering as an empty listing.
   */
  async get(parent: { companyId?: string; contactId?: string }): Promise<{
    profile: GoogleBusinessProfile | null;
    suggestedQuery: string;
  }> {
    const qs = parent.companyId ? `company_id=${parent.companyId}` : `contact_id=${parent.contactId}`;
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/google-business?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to load the Google Business profile');
    }
    const body = await response.json();
    return { profile: body.data ?? null, suggestedQuery: body.suggested_query || '' };
  },

  /**
   * Run the lookup. THIS SPENDS CREDITS (DataForSEO Business Data), so it is only ever
   * called from an explicit operator action — never on mount.
   *
   * A failed lookup still returns its row: the panel has to be able to say "we could not
   * reach Google", which is a different statement from "this business has no listing".
   */
  async lookup(
    parent: { companyId?: string; contactId?: string },
    query?: string,
    countryCode?: string,
  ): Promise<{ profile: GoogleBusinessProfile; error?: string }> {
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/google-business`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_id: parent.companyId,
        contact_id: parent.contactId,
        query: query || undefined,
        // Absent = let the server resolve it (party → workspace). It refuses rather than
        // defaulting, so an unresolvable country is an error the operator can act on.
        country_code: countryCode || undefined,
      }),
    });
    const body = await response.json().catch(() => ({} as Record<string, unknown>));
    if (!response.ok && !body?.data) {
      throw new Error((body as { error?: string })?.error || 'Google Business lookup failed');
    }
    return { profile: (body as { data: GoogleBusinessProfile }).data, error: (body as { error?: string }).error };
  },

  /** Discard a wrong match so the party reads as "never looked" again. */
  async remove(id: string): Promise<void> {
    const token = await getAuthToken();
    const response = await crmFetch(`${getApiBase()}/crm-api/google-business/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to remove the Google Business profile');
    }
  },
};

// -------- CRM bank accounts (a counterparty's OWN bank details) --------

export interface CrmBankAccount {
  id: string;
  workspace_id: string;
  company_id: string | null;
  contact_id: string | null;
  bank_name: string;
  account_holder: string | null;
  iban: string | null;
  account_ref: string | null;
  currency: string;
  is_primary: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type CrmBankAccountInput = Partial<
  Pick<CrmBankAccount, 'bank_name' | 'account_holder' | 'iban' | 'account_ref' | 'currency' | 'is_primary' | 'notes'>
>;

/**
 * Bank accounts belonging to a CRM company OR contact — the counterparty's own banks (e.g. a
 * supplier IBAN you pay to). Distinct from `finance_bank_accounts` (your workspace treasury).
 * Reads + writes go through the supabase client; table RLS = is_workspace_member(workspace_id).
 * Trust fields (workspace_id / company_id / contact_id) are set here from the verified parent,
 * never spread from a caller body (mass-assignment invariant #8).
 */
export const crmBankAccountsAPI = {
  async list(parent: { companyId?: string; contactId?: string }): Promise<CrmBankAccount[]> {
    let query = (supabase as any).from('crm_bank_accounts').select('*');
    if (parent.companyId) query = query.eq('company_id', parent.companyId);
    else if (parent.contactId) query = query.eq('contact_id', parent.contactId);
    else return [];
    const { data, error } = await query
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message || 'Failed to fetch bank accounts');
    return (data ?? []) as CrmBankAccount[];
  },

  async create(
    parent: { workspaceId: string; companyId?: string; contactId?: string },
    input: CrmBankAccountInput,
  ): Promise<CrmBankAccount> {
    const payload = {
      workspace_id: parent.workspaceId,
      company_id: parent.companyId ?? null,
      contact_id: parent.companyId ? null : (parent.contactId ?? null),
      bank_name: resolveBank(input.bank_name, input.iban),
      account_holder: input.account_holder?.trim() || null,
      iban: normalizeIban(input.iban) || null,
      account_ref: input.account_ref?.trim() || null,
      currency: input.currency || 'EUR',
      is_primary: input.is_primary ?? false,
      notes: input.notes?.trim() || null,
    };
    if (!payload.bank_name) throw new Error('Bank name is required');
    // mod-97 on the WRITE path (#366 BU-9). `crm_bank_accounts` also carries a CHECK backed by
    // `public.iban_is_valid`, so a caller that skips this service still cannot store a typo —
    // this exists so the operator sees a sentence instead of a constraint-violation string.
    if (!isValidIban(payload.iban)) throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    const { data, error } = await (supabase as any).from('crm_bank_accounts').insert(payload).select('*').single();
    if (error) throw new Error(error.message || 'Failed to add bank account');
    return data as CrmBankAccount;
  },

  async update(id: string, input: CrmBankAccountInput): Promise<CrmBankAccount> {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.bank_name !== undefined) patch.bank_name = resolveBank(input.bank_name, input.iban);
    if (input.account_holder !== undefined) patch.account_holder = input.account_holder?.trim() || null;
    if (input.iban !== undefined) {
      patch.iban = normalizeIban(input.iban) || null;
      if (!isValidIban(patch.iban)) throw new Error('That IBAN fails its checksum — check it against the bank statement.');
    }
    if (input.account_ref !== undefined) patch.account_ref = input.account_ref?.trim() || null;
    if (input.currency !== undefined) patch.currency = input.currency || 'EUR';
    if (input.is_primary !== undefined) patch.is_primary = input.is_primary;
    if (input.notes !== undefined) patch.notes = input.notes?.trim() || null;
    const { data, error } = await (supabase as any).from('crm_bank_accounts').update(patch).eq('id', id).select('*').single();
    if (error) throw new Error(error.message || 'Failed to update bank account');
    return data as CrmBankAccount;
  },

  /**
   * Make this the counterparty's primary account — ONE transaction, in SQL.
   *
   * This was a client-side two-phase write: clear the other primaries, then set this one. A
   * failure between the two left the counterparty with NO primary while the toast said "Failed
   * to set primary", which reads as "nothing changed". On a payment destination. (#366 BU-4,
   * pipeline convention 3.) The RPC re-checks workspace membership itself — it is SECURITY
   * DEFINER, so RLS does not do it for us.
   */
  async setPrimary(id: string): Promise<void> {
    const { error } = await (supabase as any).rpc('crm_set_primary_bank_account', { p_account_id: id });
    if (error) throw new Error(error.message || 'Failed to set the primary bank account');
  },

  async remove(id: string): Promise<void> {
    const { error } = await (supabase as any).from('crm_bank_accounts').delete().eq('id', id);
    if (error) throw new Error(error.message || 'Failed to delete bank account');
  },
};

// -------- Bank details READ off a counterparty's own documents, awaiting review --------

/** Where a sighting came from. Closed set — `crm_bank_account_suggestions_source_check`. */
export type CrmBankSuggestionSource = 'supplier_bill_scan' | 'inbox_attachment' | 'einvoice_provider';

export interface CrmBankAccountSuggestion {
  id: string;
  workspace_id: string;
  company_id: string | null;
  contact_id: string | null;
  iban: string | null;
  account_ref: string | null;
  bank_name: string | null;
  account_holder: string | null;
  currency: string;
  /** mod-97 verdict at the time it was read. False = a typo on the paper, or a misread character. */
  checksum_ok: boolean;
  source: CrmBankSuggestionSource;
  source_ref: Record<string, unknown>;
  document_label: string | null;
  issuer_name: string | null;
  confidence: number | null;
  status: 'pending' | 'accepted' | 'dismissed';
  conflicts_with_account_id: string | null;
  resolved_bank_account_id: string | null;
  seen_count: number;
  first_seen_at: string;
  last_seen_at: string;
  /** The account on file this one disagrees with, embedded for the review card. */
  conflicts_with?: Pick<CrmBankAccount, 'id' | 'iban' | 'bank_name' | 'is_primary'> | null;
}

/** What a document said about where to pay it. Mirrors the edge reader's `DocumentBankDetails`. */
export interface DocumentBankDetailsInput {
  iban?: string | null;
  account_ref?: string | null;
  bank_name?: string | null;
  account_holder?: string | null;
}

export interface RecordBankSuggestionResult {
  /** `already_on_file` = nothing to review. `seen_again` = corroboration, not a new decision. */
  outcome: 'added' | 'new' | 'seen_again' | 'already_on_file';
  suggestion_id?: string;
  status?: 'pending' | 'accepted' | 'dismissed';
  /** True when this party already has a DIFFERENT account on file — the one to look at twice. */
  conflict?: boolean;
  checksum_ok?: boolean;
  seen_count?: number;
  bank_account_id?: string;
}

/** One supplier's read by `supplier-einvoice-details`. */
export interface EinvoiceReadResult {
  outcome: EinvoiceReadOutcome | 'no_provider_link' | 'failed';
  provider?: string;
  why?: string;
  /** `<last 4>:<record outcome>` per IBAN found, e.g. `0489:new`, `5750:already_on_file`. */
  ibans?: string[];
  phone_set?: boolean;
  email_set?: boolean;
  phones_added?: number;
  address_set?: boolean;
}

/** The bank details our document readers found on a counterparty's own invoice, held for review. */
export const crmBankAccountSuggestionsAPI = {
  /** Pending sightings for one party, newest first. Accepted/dismissed ones are not offered again. */
  async listPending(parent: { companyId?: string; contactId?: string }): Promise<CrmBankAccountSuggestion[]> {
    let query = (supabase as any)
      .from('crm_bank_account_suggestions')
      .select('*, conflicts_with:crm_bank_accounts!conflicts_with_account_id(id, iban, bank_name, is_primary)')
      .eq('status', 'pending');
    if (parent.companyId) query = query.eq('company_id', parent.companyId);
    else if (parent.contactId) query = query.eq('contact_id', parent.contactId);
    else return [];
    const { data, error } = await query.order('last_seen_at', { ascending: false });
    if (error) throw new Error(error.message || 'Failed to load suggested bank accounts');
    return (data ?? []) as CrmBankAccountSuggestion[];
  },

  /**
   * File one sighting against a party. Called at the moment the party is known — when a scanned
   * supplier invoice is booked as an expense, or when an operator saves the details off an inbox
   * attachment. An unbound sighting is deliberately NOT recorded: it would be a row nobody ever
   * looks at, which is worse than not having read it.
   */
  async record(args: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    bank: DocumentBankDetailsInput;
    currency?: string | null;
    source: CrmBankSuggestionSource;
    sourceRef?: Record<string, unknown>;
    documentLabel?: string | null;
    issuerName?: string | null;
    confidence?: number | null;
  }): Promise<RecordBankSuggestionResult> {
    const { data, error } = await (supabase as any).rpc('crm_record_bank_account_suggestion', {
      p_workspace_id: args.workspaceId,
      p_company_id: args.companyId ?? null,
      p_contact_id: args.companyId ? null : (args.contactId ?? null),
      p_iban: args.bank.iban ?? null,
      p_account_ref: args.bank.account_ref ?? null,
      p_bank_name: args.bank.bank_name ?? null,
      p_account_holder: args.bank.account_holder ?? null,
      p_currency: args.currency ?? 'EUR',
      p_source: args.source,
      p_source_ref: args.sourceRef ?? {},
      p_document_label: args.documentLabel ?? null,
      p_issuer_name: args.issuerName ?? null,
      p_confidence: args.confidence ?? null,
    });
    if (error) throw new Error(error.message || 'Failed to record the bank details found on the document');
    return (data ?? { outcome: 'new' }) as RecordBankSuggestionResult;
  },

  /**
   * Confirm one, creating the payment destination. The values passed are the OPERATOR's — the
   * suggestion only prefilled the form. Claim + insert are one transaction in the RPC, so a
   * double-click cannot add the account twice.
   */
  async accept(id: string, confirmed: {
    bankName: string;
    accountHolder?: string | null;
    iban?: string | null;
    accountRef?: string | null;
    currency?: string | null;
    isPrimary?: boolean;
  }): Promise<string> {
    const { data, error } = await (supabase as any).rpc('crm_accept_bank_account_suggestion', {
      p_suggestion_id: id,
      p_bank_name: confirmed.bankName,
      p_account_holder: confirmed.accountHolder ?? null,
      p_iban: confirmed.iban ?? null,
      p_account_ref: confirmed.accountRef ?? null,
      p_currency: confirmed.currency ?? null,
      p_is_primary: confirmed.isPrimary ?? false,
    });
    if (error) throw new Error(error.message || 'Failed to add the bank account');
    return data as string;
  },

  /** Read this supplier's own e-invoice provider page now; IBANs come back as pending sightings. */
  async readFromEinvoices(workspaceId: string, companyId: string): Promise<EinvoiceReadResult | null> {
    const { data, error } = await supabase.functions.invoke('supplier-einvoice-details', {
      body: { workspace_id: workspaceId, company_id: companyId },
    });
    if (error) throw await edgeError(error, 'Could not read their e-invoices');
    return ((data as { results?: EinvoiceReadResult[] })?.results ?? [])[0] ?? null;
  },

  /** Rule against one. The row stays — a rejected account that keeps arriving is worth knowing. */
  async dismiss(id: string, reason?: string): Promise<void> {
    const { error } = await (supabase as any).rpc('crm_dismiss_bank_account_suggestion', {
      p_suggestion_id: id, p_reason: reason ?? null,
    });
    if (error) throw new Error(error.message || 'Failed to dismiss');
  },
};

// -------- CRM phone numbers (additional named numbers for a party) --------

export type CrmPhoneType = 'mobile' | 'landline' | 'work' | 'home' | 'fax' | 'whatsapp' | 'other';

export const CRM_PHONE_TYPES: { value: CrmPhoneType; label: string }[] = [
  { value: 'mobile', label: 'Mobile' },
  { value: 'landline', label: 'Landline' },
  { value: 'work', label: 'Work' },
  { value: 'home', label: 'Home' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'fax', label: 'Fax' },
  { value: 'other', label: 'Other' },
];

export interface CrmPhone {
  id: string;
  workspace_id: string;
  company_id: string | null;
  contact_id: string | null;
  label: string;
  phone: string;
  /** Generated in the DB (digits + '+' only) — read-only, used for inbound-channel matching. */
  phone_normalized: string;
  phone_type: CrmPhoneType;
  is_primary: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type CrmPhoneInput = Partial<
  Pick<CrmPhone, 'label' | 'phone' | 'phone_type' | 'is_primary' | 'notes'>
>;

/**
 * Additional named phone numbers belonging to a CRM company OR contact (Reception, Warehouse,
 * Accounts, After-hours…). The party's MAIN number stays inline on `crm_companies.phone` /
 * `crm_contacts.phone|mobile` — that is what invoices, PDFs and the fiscal party builder read.
 * Reads + writes go through the supabase client; table RLS = is_workspace_member(workspace_id).
 * Trust fields (workspace_id / company_id / contact_id) are set here from the verified parent,
 * never spread from a caller body (mass-assignment invariant #8).
 */
export const crmPhonesAPI = {
  async list(parent: { companyId?: string; contactId?: string }): Promise<CrmPhone[]> {
    let query = (supabase as any).from('crm_phones').select('*');
    if (parent.companyId) query = query.eq('company_id', parent.companyId);
    else if (parent.contactId) query = query.eq('contact_id', parent.contactId);
    else return [];
    const { data, error } = await query
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message || 'Failed to fetch phone numbers');
    return (data ?? []) as CrmPhone[];
  },

  async create(
    parent: { workspaceId: string; companyId?: string; contactId?: string },
    input: CrmPhoneInput,
  ): Promise<CrmPhone> {
    const payload = {
      workspace_id: parent.workspaceId,
      company_id: parent.companyId ?? null,
      contact_id: parent.companyId ? null : (parent.contactId ?? null),
      label: (input.label ?? '').trim(),
      phone: (input.phone ?? '').trim(),
      phone_type: input.phone_type || 'other',
      is_primary: input.is_primary ?? false,
      notes: input.notes?.trim() || null,
    };
    if (!payload.label) throw new Error('Name is required');
    if (!payload.phone) throw new Error('Phone number is required');
    const { data, error } = await (supabase as any).from('crm_phones').insert(payload).select('*').single();
    if (error) throw new Error(error.message || 'Failed to add phone number');
    return data as CrmPhone;
  },

  async update(id: string, input: CrmPhoneInput): Promise<CrmPhone> {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.label !== undefined) patch.label = (input.label ?? '').trim();
    if (input.phone !== undefined) patch.phone = (input.phone ?? '').trim();
    if (input.phone_type !== undefined) patch.phone_type = input.phone_type || 'other';
    if (input.is_primary !== undefined) patch.is_primary = input.is_primary;
    if (input.notes !== undefined) patch.notes = input.notes?.trim() || null;
    const { data, error } = await (supabase as any).from('crm_phones').update(patch).eq('id', id).select('*').single();
    if (error) throw new Error(error.message || 'Failed to update phone number');
    return data as CrmPhone;
  },

  async remove(id: string): Promise<void> {
    const { error } = await (supabase as any).from('crm_phones').delete().eq('id', id);
    if (error) throw new Error(error.message || 'Failed to delete phone number');
  },
};
