// GENERATED MIRROR of src/modules/email/emailProviders.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/**
 * The email-sending providers a workspace may bring its own key for. Import-free: mirrored to
 * Deno by `vocab:mirror`, and `workspace_email_config_provider_check` holds the same ids.
 */

export const EMAIL_PROVIDER_IDS = ['resend', 'sendio'] as const;
export type EmailProviderId = typeof EMAIL_PROVIDER_IDS[number];

export interface EmailProviderInfo {
  id: EmailProviderId;
  label: string;
  /** REST base; both speak the Resend wire format for /emails, /audiences and /domains. */
  apiBase: string;
  keyPrefix: string;
  hidden: boolean;
  /** send.io answers 422 to a caller's own Message-ID; a reply still threads by its Reply-To tag. */
  acceptsMessageId: boolean;
  /** Edge secret holding the OPERATOR's key for this provider (the platform sender / root workspace). */
  platformKeyEnv: 'RESEND_API_KEY' | 'SENDIO_API_KEY';
  keysUrl: string;
  domainsUrl: string;
  /** The column holding this provider's key on `workspace_email_config`. */
  keyColumn: 'resend_api_key' | 'sendio_api_key';
  audienceColumn: 'resend_audience_id' | 'sendio_audience_id';
}

export const EMAIL_PROVIDERS: Record<EmailProviderId, EmailProviderInfo> = {
  resend: {
    id: 'resend',
    label: 'Resend',
    apiBase: 'https://api.resend.com',
    keyPrefix: 're_',
    hidden: true,
    acceptsMessageId: true,
    platformKeyEnv: 'RESEND_API_KEY',
    keysUrl: 'https://resend.com/api-keys',
    domainsUrl: 'https://resend.com/domains',
    keyColumn: 'resend_api_key',
    audienceColumn: 'resend_audience_id',
  },
  sendio: {
    id: 'sendio',
    label: 'send.io',
    apiBase: 'https://api.send.io',
    keyPrefix: 'mx_',
    hidden: false,
    acceptsMessageId: false,
    platformKeyEnv: 'SENDIO_API_KEY',
    keysUrl: 'https://app.send.io/integrations/api-keys',
    domainsUrl: 'https://app.send.io/domains',
    keyColumn: 'sendio_api_key',
    audienceColumn: 'sendio_audience_id',
  },
};

export const OFFERED_EMAIL_PROVIDER_IDS: readonly EmailProviderId[] = EMAIL_PROVIDER_IDS.filter((id) => !EMAIL_PROVIDERS[id].hidden);

export const OFFERED_EMAIL_PROVIDER_NAMES = OFFERED_EMAIL_PROVIDER_IDS.map((id) => EMAIL_PROVIDERS[id].label).join(' or ');

export const DEFAULT_EMAIL_PROVIDER: EmailProviderId = 'sendio';

/**
 * The ONE provider the product presents and the platform sender uses. User-facing copy reads
 * `ACTIVE_EMAIL_PROVIDER.label` instead of naming a vendor, so changing the default changes the app.
 */
export const ACTIVE_EMAIL_PROVIDER: EmailProviderInfo = EMAIL_PROVIDERS[DEFAULT_EMAIL_PROVIDER];

/** Unknown or missing → the default, so a bad stored value can never select no provider. */
export function emailProviderOf(value: unknown): EmailProviderInfo {
  return (EMAIL_PROVIDER_IDS as readonly string[]).includes(String(value))
    ? EMAIL_PROVIDERS[value as EmailProviderId]
    : EMAIL_PROVIDERS[DEFAULT_EMAIL_PROVIDER];
}
