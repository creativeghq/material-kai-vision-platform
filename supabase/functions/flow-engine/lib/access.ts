import type { DbClient } from '../../_shared/supabase-client.ts';
import { isUuid } from './types.ts';

/** May run an operator (is_global) flow on demand. */
export async function isPlatformAdmin(supabase: DbClient, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from('user_profiles')
    .select('roles!user_profiles_role_id_fkey(name)')
    .eq('user_id', userId)
    .maybeSingle();
  const role = (data as { roles?: { name?: string } } | null)?.roles?.name;
  return role === 'admin' || role === 'super_admin';
}

/** Strict, with no platform-admin bypass: a tenant flow addresses its own people only. */
export async function isActiveWorkspaceMember(supabase: DbClient, userId: string, workspaceId: string): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const { data, error } = await supabase
    .from('workspace_members')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw new Error(`Could not verify workspace membership: ${error.message}`);
  return !!data;
}
