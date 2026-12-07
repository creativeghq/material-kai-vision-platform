import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { authenticate } from '../../_shared/auth.ts';
import { resolveAndAssertSeoEntitled, websiteWorkspaceFor } from './entitlement.ts';
import {
  keyFileUrl, newIndexNowKey, readKeyFile, submitIndexNow, type IndexNowSite,
} from '../../_shared/seo/indexnow.ts';

const SITE_COLUMNS = 'id, workspace_id, url, indexnow_key, indexnow_verified_at';

export async function handleIndexNow(req: Request, body: any): Promise<Response> {
  const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
  const auth = await authenticate(req);
  if (!auth.success) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId ?? (auth.level === 'secret' ? body.user_id : null);
  if (!userId) return jsonResponse({ success: false, error: 'user_id is required' }, 400);

  // Tenancy from the website row and the caller's capability on its workspace, never from the body.
  const workspaceId = await websiteWorkspaceFor(supabase, userId, body.website_id);
  if (!workspaceId) return jsonResponse({ success: false, error: 'Website not found' }, 404);
  const { response: entResponse } = await resolveAndAssertSeoEntitled(supabase, userId, workspaceId);
  if (entResponse) return entResponse;

  const { data: row, error } = await supabase.from('user_websites').select(SITE_COLUMNS).eq('id', body.website_id).maybeSingle();
  if (error) return jsonResponse({ success: false, error: error.message }, 500);
  if (!row) return jsonResponse({ success: false, error: 'Website not found' }, 404);
  let site = row as IndexNowSite;

  if (!site.indexnow_key) {
    const key = newIndexNowKey();
    const { data: keyed, error: keyErr } = await supabase.from('user_websites')
      .update({ indexnow_key: key, indexnow_verified_at: null }).eq('id', site.id).is('indexnow_key', null)
      .select(SITE_COLUMNS).maybeSingle();
    if (keyErr) return jsonResponse({ success: false, error: keyErr.message }, 500);
    // A concurrent request may have minted the key first; read back whichever one won.
    const { data: now } = keyed ? { data: keyed } : await supabase.from('user_websites').select(SITE_COLUMNS).eq('id', site.id).single();
    site = now as IndexNowSite;
  }

  const op = String(body.op ?? 'status');
  if (op === 'verify') {
    const check = await readKeyFile(site, site.indexnow_key!);
    const verifiedAt = check.ok ? new Date().toISOString() : null;
    const { error: upErr } = await supabase.from('user_websites').update({ indexnow_verified_at: verifiedAt }).eq('id', site.id);
    if (upErr) return jsonResponse({ success: false, error: upErr.message }, 500);
    site = { ...site, indexnow_verified_at: verifiedAt };
    if (!check.ok) return jsonResponse({ success: true, data: { ...(await status(supabase, site)), verify_error: check.reason } });
  } else if (op === 'submit') {
    const urls = Array.isArray(body.urls) ? body.urls : [];
    if (!urls.length) return jsonResponse({ success: false, error: 'urls is required' }, 400);
    const trigger = body.trigger === 'agent' ? 'agent' : 'manual';
    const result = await submitIndexNow(supabase, site, urls, { trigger, userId });
    return jsonResponse({ success: true, data: { ...(await status(supabase, site)), result } });
  } else if (op !== 'status') {
    return jsonResponse({ success: false, error: `Unknown op '${op}'. Use status, verify or submit.` }, 400);
  }
  return jsonResponse({ success: true, data: await status(supabase, site) });
}

async function status(supabase: any, site: IndexNowSite) {
  const { data } = await supabase.from('seo_indexnow_submissions')
    .select('id, urls, trigger, outcome, http_status, error, submitted_at')
    .eq('website_id', site.id).order('submitted_at', { ascending: false }).limit(10);
  return {
    website_id: site.id,
    key: site.indexnow_key,
    key_file_url: site.indexnow_key ? keyFileUrl(site, site.indexnow_key) : null,
    verified_at: site.indexnow_verified_at,
    submissions: data ?? [],
  };
}
