import { createClient } from '@supabase/supabase-js';
import { authenticate, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { assertEntitled } from '../../_shared/entitlement.ts';
import { jsonResponse } from '../../_shared/http.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { SEO_MODULE } from './entitlement.ts';

export interface WebsiteCaller {
  db: DbClient;
  userId: string;
  website: { id: string; url: string; display_name: string | null; workspace_id: string };
}

export async function websiteCaller(req: Request, body: any): Promise<WebsiteCaller | Response> {
  const auth = await authenticate(req);
  if (!auth.success) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId ?? (auth.level === 'secret' ? body.user_id : null);
  if (!userId) return jsonResponse({ success: false, error: 'user_id is required' }, 400);
  if (typeof body.website_id !== 'string') return jsonResponse({ success: false, error: 'website_id is required' }, 400);
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;
  const { data: website } = await db.from('user_websites').select('id, url, display_name, workspace_id').eq('id', body.website_id).maybeSingle();
  if (!website || !(await userHasWorkspaceCapability(db, userId, website.workspace_id, 'marketing.seo'))) {
    return jsonResponse({ success: false, error: 'Website not found' }, 404);
  }
  const ent = await assertEntitled(db, website.workspace_id, SEO_MODULE);
  return ent.ok ? { db, userId, website } : ent.response;
}
