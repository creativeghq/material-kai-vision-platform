import { roleHasCapability } from '../../_shared/roleCapabilities.generated.ts';
import { AGENT_CONFIGS } from '../agents.ts';
import { ORCHESTRATOR_IDS } from './routing.ts';
import { supabase } from './runtime.ts';

/**
 * Get user workspace membership (role + workspace_id) in a single query.
 * Replaces the previous two-query pattern (checkAgentAccess + getUserWorkspaceId).
 */
export async function getUserWorkspaceMembership(
  userId: string,
  preferredWorkspaceId?: string | null,
): Promise<{ role: string; workspaceId: string | null }> {
  try {
    // Fetch ALL memberships — never `.single()` (it errors for multi-workspace users, which
    // made the agent unusable for them). We then choose the workspace to run in.
    const { data, error } = await supabase
      .from('workspace_members')
      .select('role, workspace_id')
      .eq('user_id', userId)
      .eq('status', 'active');

    if (error || !data || data.length === 0) {
      return { role: 'viewer', workspaceId: null };
    }

    // Honor the client's active workspace ONLY if the user is a member of it (invariant 1). Without
    // one, a single membership is unambiguous; several is a guess, so run in none (#496).
    if (preferredWorkspaceId) {
      const match = data.find((m: any) => m.workspace_id === preferredWorkspaceId);
      if (match) return { role: match.role, workspaceId: match.workspace_id };
    }
    if (data.length === 1) return { role: data[0].role, workspaceId: data[0].workspace_id };
    return { role: 'viewer', workspaceId: null };
  } catch (error) {
    console.error('Error getting workspace membership:', error);
    return { role: 'viewer', workspaceId: null };
  }
}

/**
 * Check user role and agent access
 */
export function checkAgentAccess(role: string, agentId: string): { allowed: boolean; role: string } {
  // The orchestrator (JARVIS) is available to every role — it routes to a specialist
  // and per-agent/per-tool RBAC is enforced once the target agent is resolved.
  if (ORCHESTRATOR_IDS.has(agentId)) {
    return { allowed: true, role };
  }
  const agentConfig = AGENT_CONFIGS[agentId];
  if (!agentConfig) {
    return { allowed: false, role };
  }
  // An open agent is open to STAFF holding agent.use (an employee or client keeps JARVIS only); its
  // tools are narrowed per cluster capability in registerTools.
  const allowed = agentConfig.allowedRoles.includes(role)
    || (agentConfig.allowedRoles.includes('member') && roleHasCapability(role, 'agent.use')
      && roleHasCapability(role, 'workspace.read'));
  return { allowed, role };
}
