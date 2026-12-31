/** Operator-only plumbing: webhook, settings and a read-only Zernio probe. */
import { jsonResponse } from '../../_shared/http.ts';
import { isAdminAccess } from '../../_shared/auth.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { zernioApi, ensureZernioWebhook, getZernioWebhookStatus } from '../../_shared/zernio.ts';
import type { Action } from '../lib/context.ts';

export const webhookStatus: Action = async () => {
  const status = await getZernioWebhookStatus();
  return jsonResponse({ success: true, ...status });
};

export const registerWebhook: Action = async ({ supabaseClient }) => {
  try {
    const { action: outcome, status } = await ensureZernioWebhook(supabaseClient);
    return jsonResponse({ success: true, outcome, ...status });
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : String(err));
  }
};

export const getSettings: Action = async ({ supabaseClient }) => {
  const { data } = await supabaseClient.from('messaging_settings').select('*').maybeSingle();
  return jsonResponse({ settings: data || { provider: 'zernio' } });
};

export const updateSettings: Action = async ({ supabaseClient, requestBody }) => {
  const { settings } = requestBody;
  const { data, error } = await supabaseClient
    .from('messaging_settings')
    .upsert({
      ...(settings?.id ? { id: settings.id } : {}),
      ...Object.fromEntries(['is_configured', 'webhook_url', 'config'].filter((k) => settings?.[k] !== undefined).map((k) => [k, settings[k]])),
      provider: 'zernio', updated_at: new Date().toISOString(),
    })
    .select().single();
  if (error) throw error;
  return jsonResponse({ settings: data });
};

export const zernioProbe: Action = async ({ auth, requestBody }) => {
  if (!isAdminAccess(auth)) throw new HttpError(404, 'Not found');

  const rawPath = typeof requestBody.path === 'string' ? requestBody.path.trim() : '';
  if (!rawPath.startsWith('/')) {
    throw new HttpError(400, 'path is required and must start with "/" (e.g. /inbox/conversations?limit=1)');
  }
  if (/^\/\//.test(rawPath) || rawPath.includes('..') || /https?:/i.test(rawPath)) {
    throw new HttpError(400, 'path must be a bare API path, not a URL');
  }

  try {
    const data = await zernioApi('GET', rawPath);
    // `keys_only` for a question about SHAPE — which is most of them — so a shape check
    // never has to pull somebody's conversation text back through here to answer it.
    if (requestBody.keys_only) {
      const shapeOf = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.length ? [shapeOf(v[0]), `…${v.length} items`] : [];
        if (v && typeof v === 'object') {
          const out: Record<string, string> = {};
          for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            out[k] = val === null ? 'null'
              : Array.isArray(val) ? `array(${val.length})`
              : typeof val === 'object' ? 'object'
              : `${typeof val}${typeof val === 'string' && val ? '' : '(empty)'}`;
          }
          return out;
        }
        return typeof v;
      };
      return jsonResponse({ success: true, path: rawPath, shape: shapeOf(data) });
    }
    return jsonResponse({ success: true, path: rawPath, data });
  } catch (err) {
    return jsonResponse({
      success: false,
      path: rawPath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
