// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from '@supabase/supabase-js';
import { isAdminAccess, listWorkspaceIdsWithCapability, userHasWorkspaceCapability, type AuthResult } from '../../_shared/auth.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { isWorkspaceEntitled, notEntitledResponse } from '../../_shared/entitlement.ts';

export type Db = SupabaseClient<any, 'public', 'public', any, any>;
export type Ctx = ReturnType<typeof createContext>;
export type Action = (ctx: Ctx) => Promise<Response>;

/** A refusal whose body carries more than a sentence; index.ts returns it as it is. */
export class Refused extends Error {
  constructor(readonly response: Response) { super('refused'); }
}

/** One request: the caller, the body, and the only ways an action may decide which workspace it acts on. */
export function createContext(supabaseClient: Db, auth: AuthResult, requestBody: any) {
  let callerIds: string[] | null = null;
  const callerWorkspaceIds = async (): Promise<string[]> =>
    callerIds ??= await listWorkspaceIdsWithCapability(supabaseClient, auth.userId, 'inbox.use');

  /** An explicit id must be one of the caller's own (404 otherwise); without one, only a single membership is unambiguous. */
  const resolveTargetWorkspaceId = async (explicit?: string | null): Promise<string | null> => {
    if (explicit && isAdminAccess(auth)) return explicit;
    const ids = await callerWorkspaceIds();
    if (!explicit) return ids.length === 1 ? ids[0] : null;
    if (!ids.includes(explicit)) throw new HttpError(404, 'Workspace not found');
    return explicit;
  };

  const requireWorkspace = async (explicit?: string | null): Promise<string> => {
    const id = await resolveTargetWorkspaceId(explicit);
    if (!id) throw new HttpError(400, 'workspaceId is required (you belong to more than one workspace)');
    return id;
  };

  /** WhatsApp is the paid `messaging` module. No resolvable workspace leaves the action's own guards to answer. */
  const requireMessaging = async (wsId: string | null | undefined): Promise<void> => {
    if (isAdminAccess(auth) || !wsId) return;
    if (!(await isWorkspaceEntitled(supabaseClient, wsId, 'messaging'))) throw new Refused(notEntitledResponse('messaging'));
  };

  const requireWorkspaceManager = async (wsId: string, doing: string): Promise<void> => {
    if (isAdminAccess(auth)) return;
    if (!(await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, 'workspace.manage'))) {
      throw new HttpError(403, `Only a workspace owner or admin can ${doing}`);
    }
  };

  const loadForm = async (formId: unknown): Promise<Record<string, any>> => {
    const { data: form } = await supabaseClient.from('whatsapp_forms').select('*').eq('id', String(formId ?? '')).maybeSingle();
    if (!form || (!isAdminAccess(auth) && !(await callerWorkspaceIds()).includes(form.workspace_id))) {
      throw new HttpError(404, 'Form not found');
    }
    return form;
  };

  /** Workspace ids a read may see: null = unrestricted (platform secret-key caller). */
  const readScopeWorkspaceIds = async (): Promise<string[] | null> =>
    isAdminAccess(auth) ? null : await callerWorkspaceIds();

  /** A server-side send MUST name its workspace: never "any tenant's default channel". */
  const sendScopeWorkspaceIds = async (): Promise<string[]> => {
    const raw = requestBody.workspaceId ?? requestBody.workspace_id;
    const named = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    if (isAdminAccess(auth)) {
      if (!named) throw new HttpError(400, 'workspaceId is required for a server-side send');
      return [named];
    }
    const ids = await callerWorkspaceIds();
    return named ? ids.filter((id) => id === named) : ids;
  };

  return {
    supabaseClient, auth, requestBody,
    /** Null for a server-side caller: flow-engine already charged for that send. */
    billingUserId: (auth.userId ?? auth.user?.id ?? null) as string | null,
    resolveTargetWorkspaceId, requireWorkspace, requireMessaging, requireWorkspaceManager, loadForm,
    readScopeWorkspaceIds, sendScopeWorkspaceIds,
  };
}
