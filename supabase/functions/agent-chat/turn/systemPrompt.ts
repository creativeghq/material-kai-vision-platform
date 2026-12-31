import type { TurnClock } from '../../_shared/agent-user-context.ts';
import { conversationMediaContext } from '../../_shared/conversation-media.ts';
import { TOOLKIT_CLUSTERS } from '../../_shared/toolkitClusters.generated.ts';
import {
  customerAudienceGuardrails, formatBrandContextForPrompt, formatBusinessIdentityForPrompt, formatSkillsForSystemPrompt,
  formatUserContextForPrompt, getAgentSystemPrompt, getSharedOperatingDoctrine, getSharedReplyStyle, loadAgentUserContext,
  loadBrandContext, loadPrompt, longTermMemory, resolveBusinessIdentity, supabase, tryLoadPrompt,
} from '../lib/runtime.ts';
import type { CustomerThread } from './customerThread.ts';
import type { ConversationPictures } from './media.ts';
import { roleMayUseCluster, type ToolSelection } from './toolkits.ts';
import type { TurnRequest } from './types.ts';

/** How to use one toolkit's tools; `null` when nobody has written it. */
export const toolkitGuide = (agentId: string, toolkitId: string): Promise<string | null> =>
  tryLoadPrompt(supabase, 'tool', 'toolkit_guide', `${agentId}.${toolkitId}`)
    .catch((e: unknown) => { console.warn(`[agent-chat] toolkit guide ${toolkitId} unreadable:`, e); return null; });

export interface TurnPrompt {
  systemPrompt: string;
  /** The opening part that is the same on every turn, cached for an hour. */
  systemCachePrefix: string;
  lessonsInjected: number;
  lessonIds: string[];
}

/** Everything the agent is told before it reads the conversation. */
export async function buildSystemPrompt(
  turn: TurnRequest, agentId: string, selection: ToolSelection, thread: CustomerThread, pictures: ConversationPictures, clock: TurnClock,
): Promise<TurnPrompt> {
  const { workspaceId, userId, userInput, userRole, images, conversationId, directTool, autoApprove } = turn;
  const { permittedToolIds, boundToolIds, activeToolkitIds, homeClusters } = selection;
  const { conversationMedia, priorUploadedImages } = pictures;
  const forCustomer = turn.audience === 'customer';
  const isAdmin = userRole === 'admin' || userRole === 'owner';

  let systemPrompt: string;
  try {
    systemPrompt = await getAgentSystemPrompt(supabase, agentId);
  } catch (error) {
    console.error(`❌ Failed to load system prompt for ${agentId}:`, error);
    throw new Error(`Failed to load agent configuration: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  // Appended here so fifteen agent prompts need no copy of the same rules.
  systemPrompt += `\n\n${await getSharedOperatingDoctrine(supabase)}\n\n${await getSharedReplyStyle(supabase)}`;

  // Who the workspace IS: its name, VAT number and address, which every agent is asked for.
  if (workspaceId && !(forCustomer && thread.publicThread)) {
    try {
      systemPrompt += formatBusinessIdentityForPrompt(
        await resolveBusinessIdentity(supabase, workspaceId),
      );
    } catch (bizErr) {
      console.warn('[agent-chat] business identity resolve failed:',
        bizErr instanceof Error ? bizErr.message : bizErr);
    }
  }

  // A customer turn gets the voice only; positioning, competitors and hypotheses are ours.
  if (workspaceId) {
    try {
      systemPrompt += await formatBrandContextForPrompt(
        supabase, await loadBrandContext(supabase, workspaceId), forCustomer ? 'customer' : 'internal',
      );
    } catch (brandErr) {
      console.warn('[agent-chat] brand context failed:', brandErr instanceof Error ? brandErr.message : brandErr);
    }
  }

  // ─── Customer audience: the reply POLICY, and the facts that are not tunable ───
  if (forCustomer) {
    try {
      systemPrompt += `\n\n${await getAgentSystemPrompt(supabase, 'inbox')}`;
    } catch (personaErr) {
      console.warn(
        "[agent-chat] customer turn has NO 'inbox' persona row — replying on guardrails alone. " +
        'Add it at /admin/ai-configs:',
        personaErr instanceof Error ? personaErr.message : personaErr,
      );
    }
    systemPrompt += customerAudienceGuardrails({ publicThread: thread.publicThread });
    systemPrompt += thread.factsBlock;
  }

  // How staged actions are approved: one card for the turn, or none at all under Auto-approve.
  if (!forCustomer && !directTool) {
    try {
      systemPrompt += `

${await loadPrompt(supabase, 'tool', 'approval_card', autoApprove ? 'auto' : 'manual')}`;
    } catch (e) {
      console.error('[agent-chat] approval_card prompt missing; replies may ask for one approval per action:', e);
    }
  }

  // A toolkit's guide is sent only while its tools are bound.
  if (!forCustomer) {
    const guides = await Promise.all(
      activeToolkitIds.filter((id) => !TOOLKIT_CLUSTERS[id]?.alwaysOn).map((id) => toolkitGuide(agentId, id)),
    );
    for (const g of guides) if (g) systemPrompt += `\n\n${g}`;
  }

  // load_toolkit's menu is ids only; without the tool names the agent answers without them.
  if (homeClusters && !forCustomer) {
    const deferred = Object.entries(TOOLKIT_CLUSTERS)
      .filter(([id, def]) => !activeToolkitIds.includes(id)
        && (isAdmin || !def.adminOnly)
        && roleMayUseCluster(userRole, id))
      .map(([id, def]) => [id, def.tool_ids.filter((t) => permittedToolIds.has(t) && !boundToolIds.has(t))] as const)
      .filter(([, ids]) => ids.length > 0);
    if (deferred.length > 0) {
      systemPrompt += '\n\n[TOOLKITS ON DEMAND] These are yours but not bound yet. When the request needs one, '
        + 'call load_toolkit with its id first, then the tool, in the same turn:\n'
        + deferred.map(([id, ids]) => `- ${id}: ${ids.join(', ')}`).join('\n');
    }
  }

  try {
    systemPrompt += formatSkillsForSystemPrompt(agentId);
  } catch (skillErr) {
    console.warn('⚠️ Could not load skills metadata:', skillErr);
  }

  // Everything above is the same on every turn and is cached across them; the clock (to the
  // minute), recalled memories and grounding below change per turn and must stay after it.
  const systemCachePrefix = systemPrompt;

  // Situational context and long-term memory are independent lookups, fetched concurrently.
  const [userContextRead, memoryRead, lessonsRead] = await Promise.allSettled([
    !forCustomer && workspaceId
      ? loadAgentUserContext(supabase, userId, workspaceId, clock, conversationId)
      : Promise.resolve(null),
    // 🧠 #233: ONE store per user+workspace, recalled by every agent — a fact told to Trinity is known to JARVIS.
    forCustomer ? Promise.resolve([]) : longTermMemory.recall(userId, workspaceId, null, userInput, {
      limit: 10,
      conversationId: conversationId,
    }),
    // #640: what THIS agent has learned in THIS workspace. A customer turn carries only what
    // people's rewrites of its customer replies taught it, never the internal lessons.
    workspaceId
      ? import('../../_shared/agent-lessons.ts').then((m) => m.loadActiveLessons(
          supabase, workspaceId, forCustomer ? m.INBOX_REPLY_AGENT : agentId, forCustomer ? null : userInput)
          .then((lessons) => ({ lessons, block: m.formatLessonsForContext(lessons) })))
      : Promise.resolve({ lessons: [], block: '' }),
  ]);
  if (!forCustomer && workspaceId) {
    if (userContextRead.status === 'rejected') console.warn('[agent-chat] user context failed:', userContextRead.reason);
    systemPrompt += formatUserContextForPrompt(userContextRead.status === 'fulfilled' ? userContextRead.value : null, clock);
  }

  try {
    if (memoryRead.status === 'rejected') throw memoryRead.reason;
    const memories = memoryRead.value as any[];

    if (memories.length > 0) {
      systemPrompt = systemPrompt + longTermMemory.formatForContext(memories);
      const degraded = memories.filter((m) => m.match_reason === 'recency_fallback').length;
      console.log(
        `🧠 Recalled ${memories.length} memories for ${agentId}` +
        (degraded ? ` (${degraded} via recency fallback — not semantically ranked)` : ''),
      );
    }
  } catch (memError) {
    console.warn('⚠️ Could not load long-term memories:', memError);
    // Continue without memories - not critical
  }

  let lessonsInjected = 0;
  let lessonIds: string[] = [];
  if (lessonsRead.status === 'rejected') {
    console.warn('[agent-chat] agent lessons failed to load:', lessonsRead.reason);
  } else if (lessonsRead.value.lessons.length > 0) {
    systemPrompt += lessonsRead.value.block;
    lessonsInjected = lessonsRead.value.lessons.length;
    lessonIds = lessonsRead.value.lessons.map((l) => l.id);
  }

  // Or the agent spends a round trip re-loading a toolkit it can already call.
  if (activeToolkitIds.length > 0) {
    systemPrompt += `\n\n[CONTEXT] Toolkits already loaded for this turn: ${activeToolkitIds.join(', ')}. `
      + `Their tools are bound and callable right now — do NOT call load_toolkit for any of them. `
      + `Use load_toolkit only for a cluster that is not in that list.`;
  }

  // What the user has ATTACHED, said in words.
  if (images.length > 0) {
    systemPrompt += `\n\n[CONTEXT] The user attached ${images.length} image(s) to THIS message. `
      + `They are already loaded as the reference for the image tools — call generate_gemini `
      + `(mode=image-edit for a targeted change, redesign/copy-style for a room) with no `
      + `referenceImageUrl and the attached image is used automatically. If the user's instruction `
      + `describes changing something, the thing they mean is the attached image, not a database record.`;
    if (images.length >= 2) {
      systemPrompt += `\n\n[CONTEXT] With two attachments the default is: image 1 = the MATERIAL or `
        + `STYLE reference (a tile, a swatch, an inspiration photo), image 2 = the user's own PHOTO, `
        + `the one being edited and the one whose pixels must survive. That is what the composer `
        + `labels them ("Inspiration" / "Your Room"). If the user attached them the other way round `
        + `— and "here is a tile, put it in this room" often does — pass baseImageIndex and `
        + `referenceImageIndex on generate_gemini instead of describing the order in the prompt text. `
        + `Nothing reads the prompt text for this.`;
    }
  } else if (priorUploadedImages.length > 0) {
    systemPrompt += `\n\n[CONTEXT] The user attached an image EARLIER in this conversation and has not `
      + `attached a new one on this turn. It is still available to the image tools as the default `
      + `reference — do NOT tell the user no image was received, and do not ask them to re-upload. `
      + `The user's own upload(s), newest last: ${priorUploadedImages.slice(-4).join(' ')}`;
  }

  // If there are previously generated images in the conversation, remind the agent to use them for follow-up edits
  if (conversationMedia.length > 0) {
    systemPrompt += `\n\n${conversationMediaContext(conversationMedia)} Do not respond with text only when the user is clearly asking for a visual change.`;
  }

  return { systemPrompt, systemCachePrefix, lessonsInjected, lessonIds };
}
