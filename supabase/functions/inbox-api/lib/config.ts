
export const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';

export const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

export const ATTACHMENT_BUCKET = 'pdf-documents';

export const LEGACY_ATTACHMENT_BUCKET = 'generation-images';

export const DEFAULT_INBOX_AGENT_ID = 'kai';

/** Receiving domain for inbound mail (#342). Overridable via the INBOUND_EMAIL_DOMAIN secret. */
export const DEFAULT_INBOUND_DOMAIN = 'mail.materialshub.gr';

// Base URL for customer-facing links the agent may hand out (e.g. invoice pay links).
export const PUBLIC_APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');

export type Json = Record<string, unknown>;

export interface Attachment {
  storage_bucket: string;
  storage_object_path: string;
  name?: string;
  content_type?: string;
  size?: number;
}
