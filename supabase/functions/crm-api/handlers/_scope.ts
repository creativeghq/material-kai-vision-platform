// Shared workspace-scoping for the CRM API handlers, which run under the SERVICE ROLE (RLS
// bypassed): the scope is the only boundary. It equals the row policies on crm_companies/crm_contacts:
// the CRM roles, and whoever keeps the books, because a bill or payment names a new supplier.

import type { DbClient } from '../../_shared/supabase-client.ts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { userHasWorkspaceCapability, type AuthResult } from '../../_shared/auth.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { roleHasCapability } from '../../_shared/roleCapabilities.generated.ts';

const CRM_RECORD_CAPABILITIES = ['crm.view', 'finance.operate'] as const;

export interface CrmScope {
  /** Secret-key or global admin/super_admin — unrestricted across all workspaces. */
  isGlobalOperator: boolean;
  /**
   * The caller's own active-membership workspace ids. For a non-global caller this is
   * the full set they may read/write. For a global-by-role operator it is still populated
   * (their "home" workspaces) so creates can default to one — a global operator reads
   * across all tenants but a new row must still belong to a single, concrete workspace
   * (crm_companies/crm_contacts.workspace_id is NOT NULL). Empty for secret-key callers,
   * which have no user context and must pass workspace_id explicitly on create.
   */
  workspaceIds: string[];
  /** The authenticated caller's user id (null for secret-key/no-user context). Used to
   *  stamp linked_by / created_by from the JWT rather than a client-supplied field. */
  callerUserId: string | null;
}

/** Is a crm_contacts / crm_companies row reachable by the caller's workspace scope? The SINGLE
 *  implementation behind the per-handler contactInScope/companyInScope wrappers (was copy-pasted). */
export async function rowInScope(
  supabase: DbClient,
  table: 'crm_contacts' | 'crm_companies',
  id: string,
  scope: CrmScope,
): Promise<boolean> {
  if (scope.isGlobalOperator) {
    const { data } = await supabase.from(table).select('id').eq('id', id).maybeSingle();
    return !!data;
  }
  if (scope.workspaceIds.length === 0) return false;
  const { data } = await supabase.from(table).select('id').eq('id', id).in('workspace_id', scope.workspaceIds).maybeSingle();
  return !!data;
}

/** Deleting a contact or company is an owner/admin act in the workspace that owns it. */
export async function refuseDelete(supabase: DbClient, auth: AuthResult, workspaceId: string | null | undefined): Promise<Response | null> {
  if (auth.level === 'secret') return null;
  if (await userHasWorkspaceCapability(supabase, auth.userId ?? null, workspaceId, 'workspace.manage')) return null;
  return new Response(
    JSON.stringify({ error: 'Only a workspace owner or admin can delete contacts and companies.' }),
    { status: 403, headers: corsHeaders },
  );
}

/** UUID guard shared by the handlers. */
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export async function getCrmScope(
  adminClient: DbClient,
  auth: AuthResult,
): Promise<CrmScope> {
  // Server-to-server secret key → full admin access (no user context).
  if (auth.level === 'secret') {
    return { isGlobalOperator: true, workspaceIds: [], callerUserId: null };
  }

  const userId = auth.userId;
  if (!userId) return { isGlobalOperator: false, workspaceIds: [], callerUserId: null };

  const [{ data: prof }, { data: mems }] = await Promise.all([
    adminClient
      .from('user_profiles')
      .select('roles!user_profiles_role_id_fkey(name)')
      .eq('user_id', userId)
      .maybeSingle(),
    adminClient
      .from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', userId)
      .eq('status', 'active'),
  ]);

  // A NULL workspace_id would poison every `.in('workspace_id', …)` downstream (22P02).
  const workspaceIds = (mems ?? [])
    .filter((m: { role: string }) => roleHasCapability(m.role, CRM_RECORD_CAPABILITIES))
    .map((m: { workspace_id: string }) => m.workspace_id)
    .filter(Boolean);

  if (auth.level === 'api_key') {
    const fence = auth.apiKey?.workspace_id ?? null;
    return { isGlobalOperator: false, workspaceIds: fence ? workspaceIds.filter((w: string) => w === fence) : [], callerUserId: userId };
  }

  const globalRole = (prof as { roles?: { name?: string } } | null)?.roles?.name;
  if (globalRole && ['admin', 'super_admin'].includes(globalRole)) {
    // Global read/write across all tenants, but keep the operator's own memberships so a
    // create with no explicit workspace_id can default to their home workspace.
    return { isGlobalOperator: true, workspaceIds, callerUserId: userId };
  }

  return { isGlobalOperator: false, workspaceIds, callerUserId: userId };
}

/** The scope of one list read: the requested workspace when there is one, nothing when it is out of reach. */
export function narrowScope(scope: CrmScope, workspaceId: string | null): CrmScope {
  if (!workspaceId) return scope;
  const ok = isUuid(workspaceId) && scopeAllows(scope, workspaceId);
  return { ...scope, isGlobalOperator: false, workspaceIds: ok ? [workspaceId] : [] };
}

/** True when `workspaceId` is reachable by the scope. */
export function scopeAllows(scope: CrmScope, workspaceId: string | null | undefined): boolean {
  if (scope.isGlobalOperator) return true;
  return !!workspaceId && scope.workspaceIds.includes(workspaceId);
}
