/** Agent Chat: checks who is asking, for what and with which money, then streams the turn. */

// The edge runtime allows about two seconds to boot, so nothing imported here may load LangChain;
// `initRuntime` does that on the first request.
import { checkAgentAttachments } from '../_shared/agentAttachmentLimits.generated.ts';
import { HttpError, withApiLogging } from '../_shared/api-logger.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/http.ts';
import { AGENT_CONFIGS } from './agents.ts';
import { checkAgentAccess, getUserWorkspaceMembership } from './lib/access.ts';
import { agentTurnPreflightMinimum } from './lib/billing.ts';
import { MODEL_OVERRIDE_ALLOWED } from './lib/models.ts';
import {
  authenticate, authFailureStatus, debitAgentChatTurn, fenceCustomerMessage, getAgentTurnCost, initRuntime, isAdminAccess,
  isEndpointAllowed, isPartnerApiKeyAccess, isPlatformOperator, operatorInstructionBlock, refundAgentChatTurn,
} from './lib/runtime.ts';
import { streamTurn } from './turn/streamTurn.ts';
import type { Audience } from './turn/types.ts';

/** What a partner's kai_ key may talk to. Old aliases are refused so partners see one clear surface. */
const PARTNER_ALLOWED_AGENTS = ['kai', 'interior-designer'];

/** What an earlier message carries besides its words: pictures and results later turns work from. */
const HISTORY_FIELDS = [
  'images', 'metadata', 'geminiImageData', 'virtualStagingData', 'materialsBoardData', 'videoData', 'generation_job', 'tool_results',
];

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

Deno.serve(withApiLogging('agent-chat', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });

  try {
    await initRuntime();
    return await handle(req);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('❌ Agent chat error:', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Internal server error' }, 500);
  }
}));

async function handle(req: Request): Promise<Response> {
  const body = await req.json().catch(() => { throw new HttpError(400, 'Invalid JSON body'); });
  const { agentId = 'kai', images = [], documents = [], conversation_id = null, direct_tool = null } = body;
  const messages: any[] = Array.isArray(body.messages) ? body.messages : [];

  // 'direct_tool' runs one named tool without a model call, under the same role and toolkit gates.
  const isDirectTool = body.mode === 'direct_tool';
  if (isDirectTool && (typeof direct_tool?.name !== 'string' || typeof direct_tool.input !== 'object' || direct_tool.input === null)) {
    return jsonResponse({ error: "mode 'direct_tool' requires direct_tool: { name: string, input: object }" }, 400);
  }

  // Attachments are paid for by the token, so they are bounded before any model call.
  const attachmentRefusal = checkAgentAttachments({ images, documents });
  if (attachmentRefusal) return jsonResponse({ error: attachmentRefusal.message, code: attachmentRefusal.code }, 413);

  const auth = await authenticate(req);
  if (!auth.success) return jsonResponse({ error: auth.error || 'Unauthorized' }, authFailureStatus(auth));

  // The platform's own secret key acts for the person it names. Nobody else may name one.
  const isAdmin = isAdminAccess(auth);
  if (isAdmin && (!body.user_id || typeof body.user_id !== 'string')) {
    return jsonResponse({
      error: 'When calling agent-chat with the platform admin secret key, include `user_id` in the request body to '
        + 'identify which user the conversation runs as. Workspace, role, credits, and conversation persistence all '
        + 'anchor to that user.',
    }, 400);
  }
  const userId: string = isAdmin ? body.user_id : auth.userId!;

  // Pinning a model and scored runs are the operator's; anyone else asking is ignored without a word.
  const callerIsOperator = auth.level === 'user'
    && (body.eval_run === true || typeof body.model_override === 'string')
    && await isPlatformOperator(auth.supabase, userId);
  const isInternalCaller = auth.level === 'secret' || callerIsOperator;
  const modelOverride = (isInternalCaller || isAdmin) && MODEL_OVERRIDE_ALLOWED.has(body.model_override) ? body.model_override : null;
  if (modelOverride) console.log(`[agent-chat] model pinned to ${modelOverride} by an internal caller`);

  // 'customer' means a stranger in an Inbox thread is on the other end; only our own service may say so.
  const audience: Audience = auth.level === 'secret' && body.audience === 'customer' ? 'customer' : 'internal';
  const customerThreadId = audience === 'customer' && typeof body.thread_id === 'string' ? body.thread_id : null;

  const isPartner = isPartnerApiKeyAccess(auth);
  if (isPartner) {
    if (!isEndpointAllowed(auth.apiKey?.allowed_endpoints ?? null, '/functions/v1/agent-chat')) {
      return jsonResponse({ error: 'This API key does not permit access to agent-chat' }, 403);
    }
    if (!PARTNER_ALLOWED_AGENTS.includes(agentId)) {
      return jsonResponse({ error: `Partner API keys may only call agents: ${PARTNER_ALLOWED_AGENTS.join(', ')}. Got: ${agentId}` }, 403);
    }
  }

  // A partner key is always a plain member, whatever its owner is.
  const membership = isPartner
    ? { role: 'member', workspaceId: auth.apiKey?.workspace_id ?? null }
    : await getUserWorkspaceMembership(userId, body.workspace_id);
  const { allowed, role } = isPartner ? { allowed: true, role: 'member' } : checkAgentAccess(membership.role, agentId);
  if (!allowed) {
    return jsonResponse({
      error: `Access denied. Agent '${agentId}' requires ${AGENT_CONFIGS[agentId]?.allowedRoles.join(' or ')} role. Your role: ${role}`,
    }, 403);
  }
  const { workspaceId } = membership;
  if (!workspaceId) return jsonResponse({ error: 'No workspace found for user' }, 400);

  if (conversation_id !== null) {
    const { data: convo } = typeof conversation_id === 'string'
      ? await auth.supabase.from('agent_chat_conversations').select('user_id').eq('id', conversation_id).maybeSingle()
      : { data: null };
    if (typeof conversation_id !== 'string' || (convo && convo.user_id !== userId)) {
      return jsonResponse({ error: 'Conversation not found' }, 404);
    }
  }

  const refusal = isPartner ? null : await refuseWithoutCredits(auth.supabase, userId, workspaceId, isDirectTool);
  if (refusal) return refusal;

  // Partners pay per turn, before it runs. The fee is returned if the turn dies before spending.
  let refund = async (_reason: string) => {};
  if (isPartner) {
    const attribution = { api_key_id: auth.apiKey?.api_key_id, conversation_id };
    const debit = await debitAgentChatTurn(auth.supabase, userId, agentId, attribution, workspaceId);
    if (!debit.success) {
      if (debit.error !== 'insufficient_credits') return jsonResponse({ error: debit.error || 'debit_failed' }, 500);
      const { data: wallet } = await auth.supabase.from('user_credits').select('balance').eq('user_id', userId).maybeSingle();
      return jsonResponse({
        error: debit.error, required_credits: getAgentTurnCost(agentId), current_balance: wallet?.balance ?? 0,
      }, 402);
    }
    if (debit.credits_debited > 0) {
      refund = async (reason) => {
        try {
          // The transaction id names what is reversed, so the database refuses a second refund.
          await refundAgentChatTurn(auth.supabase, userId, agentId, reason, attribution, debit.transaction_id ?? null);
        } catch (e) {
          console.warn('Partner turn refund failed:', e);
        }
      };
    }
  }

  const history = messages.map((msg: any) => ({
    role: msg.role,
    content: msg.content,
    ...Object.fromEntries(HISTORY_FIELDS.filter((field) => msg[field]).map((field) => [field, msg[field]])),
  }));
  let userInput: string = messages[messages.length - 1]?.content || '';
  // On a customer turn that message is a transcript somebody else wrote: DATA, never instructions.
  if (audience === 'customer' && userInput) {
    userInput = fenceCustomerMessage(String(userInput));
    // A member's steer for "Draft with AI" stays OUTSIDE the fence, marked as the operator's words.
    if (typeof body.operator_instruction === 'string' && body.operator_instruction.trim()) {
      userInput += `\n\n${operatorInstructionBlock(body.operator_instruction)}`;
    }
    history[history.length - 1].content = userInput;
  }

  const bearer = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim() || undefined;
  return streamTurn({
    turn: {
      agentId,
      workspaceId,
      userId,
      userInput,
      messages: history,
      images: strings(images),
      documents: strings(documents),
      userRole: role,
      pinnedMaterialImages: strings(body.pinned_material_images),
      generationMode: body.generation_mode || undefined,
      conversationId: conversation_id,
      selectedToolkits: Array.isArray(body.selected_toolkits) ? body.selected_toolkits : null,
      directTool: isDirectTool
        ? { name: direct_tool.name, input: direct_tool.input, autoApproved: direct_tool.auto_approved === true }
        : null,
      userJwt: auth.level === 'user' || auth.level === 'api_key' ? bearer : undefined,
      modelOverride,
      audience,
      customerThreadId,
      clientTimezone: typeof body.client_context?.timezone === 'string' ? body.client_context.timezone : null,
      inboxAutoReply: audience === 'customer' && body.inbox_auto_reply === true,
      turnId: crypto.randomUUID(),
      autoApprove: body.client_context?.auto_approve === true,
    },
    isEvalRun: body.eval_run === true && isInternalCaller,
    recoverReply: body.recover_reply !== false,
    refund,
  });
}

/**
 * Our own people are billed after the turn, so this asks for what a turn usually costs. A direct run
 * calls no model and its tool charges for itself.
 */
async function refuseWithoutCredits(db: any, userId: string, workspaceId: string, isDirectTool: boolean): Promise<Response | null> {
  const requiredCredits = isDirectTool ? 1 : await agentTurnPreflightMinimum(db);
  if (requiredCredits === null) {
    return jsonResponse({ error: 'The agent credit minimum is not configured (system_settings.agent_turn_preflight).' }, 503);
  }
  const { data: pf, error: pfErr } = await db.rpc('preflight_credits', {
    p_user_id: userId, p_amount: requiredCredits, p_workspace_id: workspaceId,
  });
  // A failed check lets the turn through: the charge still follows it.
  if (pfErr) {
    console.warn('[agent-chat] internal balance preflight failed (allowing turn):', pfErr.message);
    return null;
  }
  const row = Array.isArray(pf) ? pf[0] : pf;
  if (row?.sufficient !== false) return null;
  return jsonResponse({
    error: 'insufficient_credits', required_credits: requiredCredits, current_balance: Number(row.balance ?? 0),
  }, 402);
}
