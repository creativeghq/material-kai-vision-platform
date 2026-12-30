/** Business-identity validation, as a provider interface rather than an `if` (#329). */

export type IdentityProviderId = 'aade' | 'vies';

/** Normalized shape every adapter returns, whatever its upstream looks like. */
export interface IdentityLookupResult {
  /** true = the authority recognises it, false = it does not, null = we could not ask. */
  valid: boolean | null;
  provider: IdentityProviderId;
  /** Registered legal name, in the registry's own script. */
  legalName?: string | null;
  /** Latin transliteration when the registry answers in another script. A readability aid only. */
  legalNameLatin?: string | null;
  address?: string | null;
  /** Column patch for `crm_companies`, ready to write or prefill. */
  fields?: Record<string, unknown>;
  /** Set when we deliberately did not ask, or could not. */
  skippedReason?: 'unsupported_country' | 'unreachable' | 'bad_input';
  message?: string;
  checkedAt: string;
}

export interface IdentityLookupArgs {
  countryCode: string;
  vatNumber: string;
  /** Free-text name, when the caller has one — some adapters use it to disambiguate. */
  name?: string;
  workspaceId?: string;
  /** When set, the adapter may cache its answer onto that CRM row. */
  companyId?: string;
  onProgress?: (line: string) => void;
}

