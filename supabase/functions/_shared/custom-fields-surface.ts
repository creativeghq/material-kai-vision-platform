import type { DbClient } from './supabase-client.ts';
import { captureException } from './sentry.ts';

/** One custom field as a customer-facing document prints it. */
export interface SurfaceField { key: string; label: string; value: string }

/**
 * The ONLY way a custom field reaches something that leaves the workspace: the SQL allowlist
 * projection `custom_fields_for_surface`. Never send a row's raw `custom_fields`.
 * A failed projection prints no custom fields (reported to Sentry) rather than failing the document.
 */
export async function customFieldsForSurface(
  db: DbClient,
  recordType: string,
  recordId: string | null | undefined,
  surface: string,
  lang = 'en',
): Promise<SurfaceField[]> {
  if (!recordId) return [];
  const { data, error } = await db.rpc('custom_fields_for_surface', {
    p_record_type: recordType, p_record_id: recordId, p_surface: surface, p_lang: lang,
  });
  if (error) {
    console.error('[custom-fields] projection failed', recordType, surface, error.message);
    await captureException(new Error(`custom_fields_for_surface failed: ${error.message}`), {
      tags: { surface, record_type: recordType },
    });
    return [];
  }
  return Array.isArray(data) ? (data as SurfaceField[]) : [];
}

/** The quote's customer block: the company's fields when the quote names one, else the contact's. */
export function customerBlockFields(
  db: DbClient,
  companyId: string | null | undefined,
  contactId: string | null | undefined,
  lang = 'en',
): Promise<SurfaceField[]> {
  return companyId
    ? customFieldsForSurface(db, 'company', companyId, 'quote_customer_block', lang)
    : customFieldsForSurface(db, 'contact', contactId, 'quote_customer_block', lang);
}

/**
 * A record's custom values for a service-role API response: unrestricted ones plus the restricted
 * ones this user's role may read. Call only after deciding the user may see the record.
 */
export async function customFieldsForUser(
  db: DbClient,
  userId: string | null | undefined,
  recordType: string,
  recordId: string,
  fallback: unknown,
): Promise<Record<string, unknown>> {
  const base = fallback && typeof fallback === 'object' && !Array.isArray(fallback) ? fallback as Record<string, unknown> : {};
  if (!userId) return base;
  const { data, error } = await db.rpc('custom_fields_for_user', {
    p_user_id: userId, p_record_type: recordType, p_record_ids: [recordId],
  });
  if (error) {
    console.error('[custom-fields] values for user failed', recordType, error.message);
    return base;
  }
  return ((data as Record<string, Record<string, unknown>> | null)?.[recordId]) ?? base;
}
