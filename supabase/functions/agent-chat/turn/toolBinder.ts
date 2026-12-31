import type { ApplyToolkitResult } from '../../_shared/tools/toolkit-tools.ts';
import { TOOLKIT_CLUSTERS } from '../../_shared/toolkitClusters.generated.ts';
import { loadVocabulary } from '../../_shared/vocabularies.ts';
import { AGENT_CONFIGS } from '../agents.ts';
import { getSkillsForAgent, isPlatformOperator, supabase, userHasWorkspaceCapability } from '../lib/runtime.ts';
import type { Access, ToolContext } from '../tools/binding.ts';
import { buildTools } from '../tools/index.ts';
import type { CustomerThread } from './customerThread.ts';
import type { ConversationPictures } from './media.ts';
import { toolkitGuide } from './systemPrompt.ts';
import { roleMayUseCluster, type ToolSelection, toolsDeniedToRole } from './toolkits.ts';
import type { TurnRequest } from './types.ts';
import { type ConnectedWebsites, connectedWebsites } from './websites.ts';

const isSeoTool = (id: string) => id.startsWith('seo_') || id === 'create_seo_article';

/** The first answer is kept for the turn, and nothing is asked until somebody needs it. */
function once<T>(ask: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | null = null;
  return () => (answer ??= ask());
}

export interface BoundTools {
  /** LIVE: load_toolkit adds to it, and the next step of the turn binds what it added. */
  tools: any[];
  /** What the starting tools need said about them in the prompt. */
  promptBlock: string;
}

/** Builds the tools a turn starts with, and the two that let the agent ask for more. */
export async function bindTools(
  turn: TurnRequest, agentId: string, selection: ToolSelection, thread: CustomerThread, pictures: ConversationPictures, today: string,
): Promise<BoundTools> {
  const { workspaceId, userId, userJwt, userRole, onChunk } = turn;
  const { permittedToolIds, boundToolIds, boundMetaTools } = selection;
  const forCustomer = turn.audience === 'customer';
  const isAdmin = userRole === 'admin' || userRole === 'owner';
  const tools: any[] = [];
  const mergeTools = (incoming: any[]) => {
    for (const t of incoming) if (t && !tools.some((x: any) => x?.name === t.name)) tools.push(t);
  };

  // A workspace owner is any signup, so what reads across tenants asks for the platform's own staff.
  const isOperator = once(() => isPlatformOperator(supabase, userId));
  const isOperatorSession = async () => !!userJwt && !userJwt.startsWith('kai_') && await isOperator();
  // SEO tools spend the workspace's own credits, so the paid module decides and not the role (#401).
  const canUseSeo = once(async () => {
    if (isAdmin) return true;
    const { data, error } = await supabase.rpc('is_workspace_entitled', { p_workspace_id: workspaceId, p_module_slug: 'seo-toolkit' });
    if (error) console.warn('[agent-chat] seo entitlement check failed:', error.message);
    return data === true;
  });
  const websites = once(() => connectedWebsites(workspaceId));
  const NO_WEBSITES: ConnectedWebsites = { defaultWebsite: null, block: '' };
  const websitesFor = async (ids: Iterable<string>) => [...ids].some(isSeoTool) && await canUseSeo() ? await websites() : NO_WEBSITES;

  const may = async (access: Access): Promise<boolean> => {
    switch (access) {
      case 'everyone': return true;
      case 'admin': return isAdmin;
      case 'seo': return canUseSeo();
      case 'operator': return isAdmin && await isOperator();
      case 'operatorSession': return isAdmin && await isOperatorSession();
    }
  };

  const deniedByRole = toolsDeniedToRole(userRole);
  const base: Omit<ToolContext, 'defaultWebsite'> = {
    supabase, userId, workspaceId, userJwt, agentId, isAdmin, today, onChunk, isOperatorSession,
    conversationId: turn.conversationId ?? undefined,
    sendProgress: (status) => {
      try { onChunk?.({ type: 'tool_progress', status, timestamp: Date.now() }); } catch { /* the stream may be closed */ }
    },
    sharedCatalogue: !forCustomer && await userHasWorkspaceCapability(supabase, userId, workspaceId, 'marketplace.browse'),
    images: turn.images,
    documents: turn.documents,
    pinnedMaterialImages: turn.pinnedMaterialImages,
    generationMode: turn.generationMode,
    toolImages: pictures.toolImages,
    conversationImages: pictures.conversationImages,
    conversationMedia: pictures.conversationMedia,
    directToolName: turn.directTool?.name,
    typedText: async () => (await import('../../_shared/finance/mydata-intent.ts')).userTurnText(turn.messages, turn.userInput),
    sourcingMarkets: () => loadVocabulary(supabase, 'sourcing_markets'),
  };
  const build = async (requested: Iterable<string>) => {
    const ids = new Set([...requested].filter((t) => !deniedByRole.has(t)));
    const { defaultWebsite, block } = await websitesFor(ids);
    mergeTools(await buildTools(ids, { ...base, defaultWebsite }, may));
    return block;
  };

  const applyToolkitInRun = async (toolkitId: string): Promise<ApplyToolkitResult> => {
    const def = TOOLKIT_CLUSTERS[toolkitId];
    if (!def) return { success: false, error: `Unknown toolkit "${toolkitId}".` };
    const allowedIds = def.tool_ids.filter((t) => permittedToolIds.has(t));
    if (allowedIds.length === 0) return { success: false, error: whoHandles(toolkitId, agentId) };
    const block = await build(allowedIds);
    const present = allowedIds.filter((id) => tools.some((t: any) => t?.name === id));
    if (present.length === 0) {
      return { success: false, error: `Could not load "${toolkitId}" (admin-only or unavailable for your role).` };
    }
    const guide = [await toolkitGuide(agentId, toolkitId), block.trim()].filter(Boolean).join('\n\n');
    return { success: true, tool_ids: present, toolkit_name: toolkitId, ...(guide ? { guide } : {}) };
  };

  /** A tool that cannot be made costs itself, never the turn. */
  const attach = async (what: string, make: () => Promise<any[]>) => {
    try { mergeTools(await make()); } catch (e) { console.warn(`⚠️ Could not register ${what}:`, e); }
  };

  if (boundMetaTools.includes('load_toolkit')) {
    // The menu holds only what this person's agent can load; anything else is a wasted turn.
    const loadableToolkitIds = Object.keys(TOOLKIT_CLUSTERS)
      .filter((id) => !TOOLKIT_CLUSTERS[id].alwaysOn)
      .filter((id) => isAdmin || !TOOLKIT_CLUSTERS[id].adminOnly)
      .filter((id) => roleMayUseCluster(userRole, id))
      .filter((id) => TOOLKIT_CLUSTERS[id].tool_ids.some((t) => permittedToolIds.has(t)));
    if (loadableToolkitIds.length > 0) {
      await attach('load_toolkit', async () => [
        (await import('../../_shared/tools/toolkit-tools.ts')).createLoadToolkitTool(onChunk, applyToolkitInRun, loadableToolkitIds),
      ]);
    }
  }
  if (boundMetaTools.includes('request_input')) {
    await attach('request_input', async () => [
      (await import('../../_shared/tools/input-request-tools.ts')).createRequestInputTool(onChunk),
    ]);
  }

  // In no toolkit on purpose: a toolkit can be asked for, and these may only follow from the thread.
  const { account } = thread;
  if (forCustomer && account) {
    await attach('customer account tools', async () =>
      (await import('../../_shared/tools/customer-account-tools.ts')).createCustomerAccountTools(supabase, account) as any[]);
  }
  const { customerThreadId } = turn;
  const threadWorkspaceId = thread.workspaceId;
  if (forCustomer && customerThreadId && threadWorkspaceId && turn.inboxAutoReply) {
    await attach('the inbox handoff tool', async () => [
      (await import('../../_shared/inbox-handoff.ts')).createInboxHandoffTool(supabase, { workspaceId: threadWorkspaceId, threadId: customerThreadId }),
    ]);
  }
  if (getSkillsForAgent(agentId).length > 0) {
    await attach('load_skill', async () => [(await import('../../_shared/tools/skills-tools.ts')).createLoadSkillTool(agentId)]);
  }

  return { promptBlock: await build(boundToolIds), tools };
}

function whoHandles(toolkitId: string, agentId: string): string {
  const { tool_ids } = TOOLKIT_CLUSTERS[toolkitId];
  const owners = [...new Set(
    Object.values(AGENT_CONFIGS)
      .filter((c) => c.id !== agentId && c.tools.some((t) => tool_ids.includes(t)))
      .map((c) => c.name),
  )];
  return `The "${toolkitId}" toolkit isn't available in this chat. `
    + (owners.length ? `${owners.join(' or ')} handles it. ` : 'No agent in this workspace has it. ')
    + 'Use the tools you already have to help as much as possible; if the request genuinely '
    + 'needs that capability, say plainly who handles it and what to ask there.';
}

/** What a suggestion may be built on: the tools really bound, clipped to what each is for. */
export function describeBoundTools(tools: any[]): string[] {
  return tools
    .filter((t: any) => typeof t?.name === 'string')
    .map((t: any) => `${t.name}: ${String(t.description ?? '').slice(0, 160)}`);
}
