import type { DbClient } from './supabase-client.ts';
import { API_KEY_ENDPOINTS } from './apiKeyEndpoints.generated.ts';
import { keyWorkspaceFence, requestContext } from './request-context.ts';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { bootstrapSecretsFromDb } from './secrets-bootstrap.ts';
import { roleHasCapability, type Capability } from './roleCapabilities.generated.ts';
import { secretMatches } from './timing-safe.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

// New API key format (set in Supabase dashboard > Project Settings > Edge Functions > Secrets)
// API_SECRET_KEY = sb_secret_... (for server-to-server admin access)
// API_PUBLISHABLE_KEY = sb_publishable_... (for client access)
const supabaseSecretKey = Deno.env.get('API_SECRET_KEY') || '';
const supabasePublishableKey = Deno.env.get('API_PUBLISHABLE_KEY') || '';
const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';

/**
 * A client that RLS ACTUALLY APPLIES TO — the anon key plus the caller's own JWT, so Postgres sees
 * the real `auth.uid()` and every policy runs. This is what `supabase` is not.
 */
function rlsBoundClient(token: string | null): DbClient | null {
  if (!supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  }) as DbClient;
}

export type AuthLevel = 'secret' | 'user' | 'anon' | 'api_key' | 'none';

export interface ApiKeyContext {
  api_key_id: string;
  user_id: string;
  workspace_id: string | null;
  allowed_endpoints: string[] | null;
  rate_limit_per_min: number;
}

export interface AuthResult {
  success: boolean;
  level: AuthLevel;
  user: User | null;
  userId: string | null;
  error: string | null;
  /**
   * SERVICE-ROLE CLIENT. RLS DOES NOT APPLY, at any auth level.
   *
   * Tenant isolation on this client is whatever the handler writes itself — a forgotten
   * `.eq('workspace_id', …)` is a full cross-tenant read and the database will not stop it
   * (CLAUDE.md invariant 1). Prefer `supabaseAsUser` for anything reading tenant data on behalf
   * of a user.
   */
  supabase: DbClient;
  /** The same connection with RLS ENFORCED as the calling user (#197 item 4). */
  supabaseAsUser?: DbClient | null;
  apiKey?: ApiKeyContext | null;
  /** The token could not be CHECKED (Auth 5xx / unreachable) — not that it was refused. */
  unavailable?: boolean;
}

const AUTH_UNAVAILABLE = 'Sign-in check is temporarily unavailable. Please try again in a moment.';

/** 503 when the auth service could not answer, 401 when it refused the caller. */
export function authFailureStatus(auth: Pick<AuthResult, 'unavailable'>): 401 | 503 {
  return auth.unavailable ? 503 : 401;
}

/** Unified authentication handler for Supabase Edge Functions */
export async function authenticate(
  req: Request,
  options: Parameters<typeof authenticateUnscoped>[1] = {},
): Promise<AuthResult> {
  const result = await authenticateUnscoped(req, options);
  const ctx = requestContext.getStore();
  if (ctx && result.success && result.userId) ctx.userId = result.userId;
  return result;
}

async function authenticateUnscoped(
  req: Request,
  options: {
    requireUser?: boolean;      // Require a valid user JWT (default: false)
    allowedRoles?: string[];    // Require user to have one of these roles
    allowAnon?: boolean;        // Allow anonymous access with just apikey (default: false)
  } = {}
): Promise<AuthResult> {
  const { requireUser = false, allowedRoles, allowAnon = false } = options;

  // Create admin client for validation
  const adminClient = createClient(supabaseUrl, supabaseServiceKey);

  // Bootstrap DB-stored secrets into Deno.env (env-first, DB-fallback). Memoised per worker so
  // every authenticate() call after the first is a no-op. Existing Deno.env.get() calls in
  // downstream code transparently pick up admin-saved values when env is unset.
  // Fire-and-await so the first authenticate() blocks until env is populated; subsequent calls
  // resolve immediately from the cached promise.
  await bootstrapSecretsFromDb(adminClient);

  // Get headers
  const apiKey = req.headers.get('apikey') || req.headers.get('x-api-key');
  const authHeader = req.headers.get('Authorization');

  // Partner API key: Authorization: Bearer kai_<...>
  // Looked up against public.api_keys table — same shape MIVAA's price/mention partner endpoints use.
  if (authHeader) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token.startsWith('kai_')) {
      const partnerAuth = await validatePartnerApiKey(adminClient, token);
      // Partner key parse-attempted: return its verdict directly. Don't fall through to JWT validation
      // for kai_* prefixes — the token shape is unambiguous and falling through leaks
      // misleading "Invalid JWT" errors on what is really a missing/disabled api_keys row.
      if (partnerAuth.success && allowedRoles && allowedRoles.length > 0 &&
          !(partnerAuth.userId && await holdsAnyRole(adminClient, partnerAuth.userId, allowedRoles))) {
        return { ...partnerAuth, success: false, level: 'none', error: `Access denied. Required roles: ${allowedRoles.join(', ')}` };
      }
      if (partnerAuth.success && !API_KEY_ENDPOINTS.has(functionName(req))) {
        return { ...partnerAuth, success: false, level: 'none', error: 'This endpoint does not accept API keys' };
      }
      if (partnerAuth.success && !isEndpointAllowed(partnerAuth.apiKey?.allowed_endpoints ?? null, functionPath(req))) {
        return { ...partnerAuth, success: false, level: 'none', error: 'This API key does not permit access to this endpoint' };
      }
      const ctx = requestContext.getStore();
      if (partnerAuth.success && ctx) ctx.keyWorkspaceId = partnerAuth.apiKey?.workspace_id ?? null;
      return partnerAuth;
    }

    // Service-role / admin-secret on the Authorization BEARER (internal server-to-server).
    // After the new-API-key migration the injected SUPABASE_SERVICE_ROLE_KEY is the opaque
    // sb_secret_ key. Internal callers (MIVAA, agent-chat, other edge fns) send it as
    // `Bearer <key>` WITHOUT an apikey header, so the apikey-secret path below misses it and
    // they fall through to validateUserToken(getUser) → 401.
    if ((supabaseServiceKey && token === supabaseServiceKey) ||
        (supabaseSecretKey && token === supabaseSecretKey)) {
      return {
        success: true,
        level: 'secret',
        user: null,
        userId: null,
        error: null,
        supabase: adminClient,
      };
    }
  }

  // Check for secret key (full admin access, bypasses RLS)
  if (apiKey) {
    // Secret key check - must match configured SUPABASE_SECRET_KEY
    const isSecretKey = supabaseSecretKey && apiKey === supabaseSecretKey;

    if (isSecretKey) {
      return {
        success: true,
        level: 'secret',
        user: null,
        userId: null,
        error: null,
        supabase: adminClient,
      };
    }

    // Check for publishable key (client access)
    // Must match configured SUPABASE_PUBLISHABLE_KEY
    const isPublishableKey = supabasePublishableKey && apiKey === supabasePublishableKey;

    if (isPublishableKey) {
      // Publishable key is valid, now check for user JWT if required
      if (authHeader) {
        const token = authHeader.replace('Bearer ', '');
        const userAuth = await validateUserToken(adminClient, token, allowedRoles);
        if (userAuth.success) {
          return userAuth;
        }
        // If user token provided but invalid, return error
        return userAuth;
      }

      // No user token provided
      if (requireUser) {
        return {
          success: false,
          level: 'none',
          user: null,
          userId: null,
          error: 'User authentication required',
          supabase: adminClient,
        };
      }

      if (allowAnon) {
        // An anonymous caller gets an ANON-KEY client, so RLS genuinely applies with no user
        // context — which is what the original comment here claimed was already true of the
        // service-role client. It was not: service-role bypasses RLS unconditionally.
        const anonClient = rlsBoundClient(null);
        if (!anonClient) {
          return {
            success: false,
            level: 'none',
            user: null,
            userId: null,
            error: 'Anonymous access is unavailable: SUPABASE_ANON_KEY is not configured',
            supabase: adminClient,
          };
        }
        return {
          success: true,
          level: 'anon',
          user: null,
          userId: null,
          error: null,
          supabase: anonClient,
          supabaseAsUser: anonClient,
        };
      }

      return {
        success: false,
        level: 'none',
        user: null,
        userId: null,
        error: 'User authentication required',
        supabase: adminClient,
      };
    }
  }

  // Fall back to Authorization header only (user JWT)
  if (authHeader) {
    const token = authHeader.replace('Bearer ', '');
    // Validate as user token
    return await validateUserToken(adminClient, token, allowedRoles);
  }

  return {
    success: false,
    level: 'none',
    user: null,
    userId: null,
    error: 'Missing authentication',
    supabase: adminClient,
  };
}

/**
 * `allowedRoles` held as account tier OR active role in ANY workspace — never a gate on its own:
 * every signup owns a workspace. Use authenticatePlatformOperator / userHasWorkspaceCapability.
 */
async function holdsAnyRole(adminClient: DbClient, userId: string, allowedRoles: string[]): Promise<boolean> {
  const [{ data: userProfile }, { data: roles }, { data: memberships }] = await Promise.all([
    adminClient.from('user_profiles').select('role_id').eq('user_id', userId).maybeSingle(),
    adminClient.from('roles').select('id, name').in('name', allowedRoles),
    adminClient.from('workspace_members').select('role').eq('user_id', userId).eq('status', 'active').in('role', allowedRoles).limit(1),
  ]);
  const allowedRoleIds = roles?.map(r => r.id) || [];
  const globalOk = !!userProfile && allowedRoleIds.includes(userProfile.role_id);
  return globalOk || (!!memberships && memberships.length > 0);
}

/**
 * Validate a user JWT token
 */
async function validateUserToken(
  adminClient: DbClient,
  token: string,
  allowedRoles?: string[]
): Promise<AuthResult> {
  // Bound to THIS caller's JWT, so Postgres sees their real auth.uid() and policies apply.
  const asUser = rlsBoundClient(token);
  try {
    const { data: { user }, error } = await adminClient.auth.getUser(token);

    // A 5xx (or no status: network failure) means Auth could not answer — e.g. Postgres out of
    // connection slots on 2026-11-09. Reporting that as an expired token sends users to re-login.
    const errStatus = (error as { status?: number } | null)?.status;
    if (error && (errStatus === undefined || errStatus >= 500)) {
      console.error(`[auth] getUser could not be answered (status ${errStatus ?? 'none'}): ${error.message}`);
      return {
        success: false,
        level: 'none',
        user: null,
        userId: null,
        error: AUTH_UNAVAILABLE,
        unavailable: true,
        supabase: adminClient,
      };
    }

    if (error || !user) {
      return {
        success: false,
        level: 'none',
        user: null,
        userId: null,
        error: 'Invalid or expired token',
        supabase: adminClient,
      };
    }

    if (allowedRoles && allowedRoles.length > 0) {
      if (!(await holdsAnyRole(adminClient, user.id, allowedRoles))) {
        return {
          success: false,
          level: 'none',
          user,
          userId: user.id,
          error: `Access denied. Required roles: ${allowedRoles.join(', ')}`,
          supabase: adminClient,
        };
      }
    }

    return {
      success: true,
      level: 'user',
      user,
      userId: user.id,
      error: null,
      supabase: adminClient,
      supabaseAsUser: asUser,
    };
  } catch (err) {
    return {
      success: false,
      level: 'none',
      user: null,
      userId: null,
      error: AUTH_UNAVAILABLE,
      unavailable: true,
      supabase: adminClient,
    };
  }
}

/**
 * Validate a partner kai_* API key against public.api_keys.
 * Enforces is_active + expires_at. allowed_endpoints is returned to the caller
 * for route-level enforcement (e.g. agent-chat checks its own path).
 */
async function validatePartnerApiKey(
  adminClient: DbClient,
  token: string,
): Promise<AuthResult> {
  try {
    // One verifier, in SQL (#390). `api_keys.api_key` used to hold the credential in
    // directly usable form and this compared against it in plaintext. It is hashed now,
    // and the comparison lives in `verify_api_key` rather than being reimplemented in
    // Python, in four edge functions and in the browser — five implementations of "hash
    // it the same way" is five chances to disagree about encoding, and disagreeing here
    // is a total auth failure, or worse a silent mismatch on one runtime only.
    const { data: rows, error } = await adminClient.rpc('verify_api_key', { p_key: token });
    const row = Array.isArray(rows) ? rows[0] : rows;

    if (error || !row || !row.is_active) {
      return {
        success: false,
        level: 'none',
        user: null,
        userId: null,
        error: 'Invalid API key',
        supabase: adminClient,
        apiKey: null,
      };
    }

    if (row.expires_at && new Date(row.expires_at) < new Date()) {
      return {
        success: false,
        level: 'none',
        user: null,
        userId: null,
        error: 'API key expired',
        supabase: adminClient,
        apiKey: null,
      };
    }

    // The key acts in api_keys.workspace_id, and only while its owner is still an active member there.
    // A legacy key with no workspace resolves only when the owner has exactly one (#496).
    let workspaceId: string | null = null;
    if (row.user_id) {
      const { data: mems } = await adminClient
        .from('workspace_members')
        .select('workspace_id')
        .eq('user_id', row.user_id)
        .eq('status', 'active');
      const ids: string[] = (mems ?? []).map((m: { workspace_id: string }) => m.workspace_id);
      if (row.workspace_id) {
        if (!ids.includes(row.workspace_id)) {
          return {
            success: false,
            level: 'none',
            user: null,
            userId: null,
            error: "API key's workspace is no longer accessible",
            supabase: adminClient,
            apiKey: null,
          };
        }
        workspaceId = row.workspace_id;
      } else if (ids.length === 1) {
        workspaceId = ids[0];
      }
    }

    // Touch last_used_at — fire and forget
    adminClient.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', row.id).then(
      () => {},
      () => {},
    );

    return {
      success: true,
      level: 'api_key',
      user: null,
      userId: row.user_id,
      error: null,
      supabase: adminClient,
      supabaseAsUser: row.user_id ? actingClient(row.user_id, workspaceId) : null,
      apiKey: {
        api_key_id: row.id,
        user_id: row.user_id,
        workspace_id: workspaceId,
        allowed_endpoints: row.allowed_endpoints ?? null,
        rate_limit_per_min: Math.max(1, Math.min(Number(row.rate_limit_override) || 60, 600)),
      },
    };
  } catch (err) {
    return {
      success: false,
      level: 'none',
      user: null,
      userId: null,
      error: err instanceof Error ? err.message : 'API key validation failed',
      supabase: adminClient,
      apiKey: null,
    };
  }
}

/**
 * A database client that runs as `userId` for a caller holding no session JWT (a kai_ key). The
 * service key plus `x-acting-user` makes public.pre_request switch the request to that user, so
 * RLS and auth.uid() apply exactly as in their own session; `x-workspace-id` names the workspace.
 */
export function actingClient(userId: string, workspaceId?: string | null): DbClient {
  if (!userId) throw new Error('actingClient needs a user: an empty actor would run as the service role');
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'x-acting-user': userId, ...(workspaceId ? { 'x-workspace-id': workspaceId } : {}) } },
  });
}

/** `/functions/v1/<fn>/…` for the request, whichever form the runtime hands over. */
function functionName(req: Request): string {
  return new URL(req.url).pathname.replace(/^\/functions\/v1/, '').split('/').filter(Boolean)[0] ?? '';
}

function functionPath(req: Request): string {
  return `/functions/v1${new URL(req.url).pathname.replace(/^\/functions\/v1/, '')}`;
}

/**
 * Check whether a partner api_key's allowed_endpoints list permits the given path.
 * `null` allowed_endpoints means allow-all (legacy behavior). Trailing `*` is a prefix wildcard.
 */
export function isEndpointAllowed(allowed: string[] | null, path: string): boolean {
  if (!allowed) return true;
  for (const pat of allowed) {
    if (typeof pat !== 'string') continue;
    if (pat === path) return true;
    if (pat.endsWith('*') && path.startsWith(pat.slice(0, -1))) return true;
  }
  return false;
}

/**
 * Quick helper to check if request has admin/secret access
 */
export function isAdminAccess(auth: AuthResult): boolean {
  return auth.success && auth.level === 'secret';
}

/**
 * True when the request is authenticated as the platform service role — i.e. the
 * Authorization bearer equals SUPABASE_SERVICE_ROLE_KEY. This is how pg_cron jobs
 * call internal/cron edge functions (Bearer <platform_service_role_key>). Use this
 * to gate cron-only functions that have `verify_jwt = false`, so an anonymous caller
 * cannot trigger privileged platform-wide work.
 */
export function isServiceRoleRequest(req: Request): boolean {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) return false;
  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
  // supabase-js functions.invoke() with the new opaque sb_secret_ service key places it on
  // the `apikey` header, NOT Authorization. Accept the service key on EITHER header so
  // server-to-server invokes (agent-chat tools, other edge fns) are recognized — otherwise
  // Authorization-only checks 401 on exactly these calls. pg_cron sends it on Authorization.
  const apiKeyHeader = (req.headers.get('apikey') || req.headers.get('x-api-key'))?.trim();
  return bearer === key || apiKeyHeader === key;
}

/**
 * True when a cron-only function may run: either the platform service-role
 * bearer (isServiceRoleRequest) OR a matching `x-cron-secret` header against
 * CRON_SECRET. pg_cron jobs authenticate one of these two ways. Gate cron-only
 * functions on THIS rather than only isServiceRoleRequest, so a job keeps
 * working even when the service-role bearer the scheduler sends drifts from the
 * function's SUPABASE_SERVICE_ROLE_KEY (e.g. a stale/placeholder vault secret).
 */
export function isCronAuthorized(req: Request): boolean {
  if (isServiceRoleRequest(req)) return true;
  const provided = req.headers.get('x-cron-secret');
  const expected = Deno.env.get('CRON_SECRET') || '';
  return secretMatches(provided, expected);
}

/**
 * Quick helper to check if request is a partner kai_* API key call.
 */
export function isPartnerApiKeyAccess(auth: AuthResult): boolean {
  return auth.success && auth.level === 'api_key' && !!auth.apiKey;
}

/**
 * Quick helper to check if request has user access
 */
export function isUserAccess(auth: AuthResult): boolean {
  return auth.success && auth.level === 'user' && auth.user !== null;
}

/**
 * Get user ID from auth result (works for both user and admin access)
 * For admin access, returns null (no user context)
 */
export function getUserId(auth: AuthResult): string | null {
  return auth.userId;
}

/** Server-side workspace authorization for edge functions that run under the service role. */
export async function userCanAccessWorkspace(
  adminClient: DbClient,
  userId: string | null,
  workspaceId: string | null | undefined,
): Promise<boolean> {
  if (!userId || !workspaceId) return false;
  const fence = keyWorkspaceFence();
  if (fence && workspaceId !== fence) return false;
  const [{ data: mem }, { data: prof }] = await Promise.all([
    adminClient
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle(),
    adminClient
      .from('user_profiles')
      .select('roles!user_profiles_role_id_fkey(name)')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);
  if (mem) return true;
  if (fence) return false;
  const globalRole = (prof as { roles?: { name?: string } } | null)?.roles?.name;
  return !!globalRole && ['admin', 'super_admin'].includes(globalRole);
}

/**
 * True when the user may do `capability` in `workspaceId`: an ACTIVE member whose role there holds
 * it (roleCapabilities.generated.ts), or the platform operator. Membership alone is not enough.
 */
export async function userHasWorkspaceCapability(
  adminClient: DbClient,
  userId: string | null,
  workspaceId: string | null | undefined,
  capability: Capability | readonly Capability[],
): Promise<boolean> {
  if (!userId || !workspaceId) return false;
  const fence = keyWorkspaceFence();
  if (fence && workspaceId !== fence) return false;
  const [{ data: mem }, operator] = await Promise.all([
    adminClient
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle(),
    fence ? false : isPlatformOperator(adminClient, userId),
  ]);
  return operator || roleHasCapability((mem as { role?: string } | null)?.role, capability);
}

/** The workspaces where the user's ACTIVE role holds `capability` — listUserWorkspaceIds, narrowed by role. */
export async function listWorkspaceIdsWithCapability(
  adminClient: DbClient,
  userId: string | null,
  capability: Capability | readonly Capability[],
): Promise<string[]> {
  if (!userId) return [];
  const { data, error } = await adminClient
    .from('workspace_members')
    .select('workspace_id, role')
    .eq('user_id', userId)
    .eq('status', 'active');
  // Fail closed: an unreadable membership list is not "no workspaces", which reads as nothing to do.
  if (error) throw new Error(`Could not read workspace memberships: ${error.message}`);
  const fence = keyWorkspaceFence();
  return ((data ?? []) as Array<{ workspace_id: string; role: string }>)
    .filter((m) => roleHasCapability(m.role, capability) && (!fence || m.workspace_id === fence))
    .map((m) => m.workspace_id);
}

/**
 * True when the user holds a GLOBAL platform-operator role — `user_profiles.role_id →
 * roles.name` in ('admin', 'super_admin'). This is the account tier, which per CLAUDE.md is
 * true in EVERY workspace; it is the only thing in this codebase that means "operates the
 * platform".
 */
export async function isPlatformOperator(
  adminClient: DbClient,
  userId: string | null,
): Promise<boolean> {
  if (!userId) return false;
  const { data: prof } = await adminClient
    .from('user_profiles')
    .select('roles!user_profiles_role_id_fkey(name)')
    .eq('user_id', userId)
    .maybeSingle();
  const globalRole = (prof as { roles?: { name?: string } } | null)?.roles?.name;
  return !!globalRole && ['admin', 'super_admin'].includes(globalRole);
}

/** The operator question for a REQUEST: a kai_ key never operates the platform, whoever owns it. */
export async function callerIsPlatformOperator(auth: AuthResult): Promise<boolean> {
  return auth.level === 'user' && await isPlatformOperator(auth.supabase, auth.userId);
}

/**
 * Authenticate a caller who must operate the PLATFORM. Secret/service-role callers pass; a user
 * passes only via isPlatformOperator; a partner kai_ key never does. `allowedRoles` cannot express
 * this gate (see holdsAnyRole).
 */
export async function authenticatePlatformOperator(req: Request): Promise<AuthResult> {
  const auth = await authenticate(req, { requireUser: false });
  if (!auth.success || auth.level === 'secret') return auth;
  if (auth.level === 'user' && await isPlatformOperator(auth.supabase, auth.userId)) return auth;
  return { ...auth, success: false, level: 'none', error: 'Platform operator access required' };
}

/**
 * Return the set of workspace ids the user is an ACTIVE member of. Empty array for a
 * user with no memberships. Used by fan-out handlers (e.g. inbound sync) to constrain a
 * manual/JWT-triggered run to the caller's own tenants.
 */
export async function listUserWorkspaceIds(
  adminClient: DbClient,
  userId: string | null,
): Promise<string[]> {
  if (!userId) return [];
  const { data } = await adminClient
    .from('workspace_members')
    .select('workspace_id')
    .eq('user_id', userId)
    .eq('status', 'active');
  const fence = keyWorkspaceFence();
  return (data ?? []).map((r: { workspace_id: string }) => r.workspace_id).filter((w: string) => !fence || w === fence);
}
