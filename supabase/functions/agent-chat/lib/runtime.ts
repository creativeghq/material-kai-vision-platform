import { CLAUDE_HAIKU, langchainThinking } from '../../_shared/claude-models.ts';
import type { AgentMemory } from '../../_shared/agent-memory.ts';
import type { AICallLogger } from '../../_shared/ai-logger.ts';

/** The model every substantive turn runs on. */
export const MAIN_MODEL = 'claude-opus-5-5';

type Auth = typeof import('../../_shared/auth.ts');
type Prompts = typeof import('../../_shared/prompt-utils.ts');
type Credits = typeof import('../../_shared/credit-utils.ts');
type Skills = typeof import('../../_shared/skills-loader.ts');
type Audience = typeof import('../../_shared/customer-audience.ts');
type UserContext = typeof import('../../_shared/agent-user-context.ts');
type Business = typeof import('../../_shared/business-identity.ts');
type Brand = typeof import('../../_shared/brand-context.ts');
type Messages = typeof import('@langchain/core/messages');
type Graph = typeof import('@langchain/langgraph');

// The edge runtime allows about two seconds to boot, so every heavy module is loaded by the first
// request and published here. Importers see the value once `initRuntime` has run.
export let ANTHROPIC_API_KEY: string;
export let supabase: any;
export let z: typeof import('zod').z;
export let ChatAnthropic: typeof import('@langchain/anthropic').ChatAnthropic;
export let StateGraph: Graph['StateGraph'];
export let Annotation: Graph['Annotation'];
export let END: Graph['END'];
export let START: Graph['START'];
export let HumanMessage: Messages['HumanMessage'];
export let AIMessage: Messages['AIMessage'];
export let SystemMessage: Messages['SystemMessage'];
export let extractTextContent: typeof import('../../_shared/langgraph-core.ts').extractTextContent;
export let debitAgentChatTurn: Credits['debitAgentChatTurn'];
export let refundAgentChatTurn: Credits['refundAgentChatTurn'];
export let getAgentTurnCost: Credits['getAgentTurnCost'];
export let authenticate: Auth['authenticate'];
export let authFailureStatus: Auth['authFailureStatus'];
export let isAdminAccess: Auth['isAdminAccess'];
export let isPlatformOperator: Auth['isPlatformOperator'];
export let userHasWorkspaceCapability: Auth['userHasWorkspaceCapability'];
export let isPartnerApiKeyAccess: Auth['isPartnerApiKeyAccess'];
export let isEndpointAllowed: Auth['isEndpointAllowed'];
export let getAgentSystemPrompt: Prompts['getAgentSystemPrompt'];
export let getSharedOperatingDoctrine: Prompts['getSharedOperatingDoctrine'];
export let getSharedReplyStyle: Prompts['getSharedReplyStyle'];
export let loadPrompt: Prompts['loadPrompt'];
export let tryLoadPrompt: Prompts['tryLoadPrompt'];
export let renderPromptTemplate: Prompts['renderPromptTemplate'];
export let getSkillsForAgent: Skills['getSkillsForAgent'];
export let formatSkillsForSystemPrompt: Skills['formatSkillsForSystemPrompt'];
export let clampToolsForCustomer: Audience['clampToolsForCustomer'];
export let isCustomerAudience: Audience['isCustomerAudience'];
export let fenceCustomerMessage: Audience['fenceCustomerMessage'];
export let customerAudienceGuardrails: Audience['customerAudienceGuardrails'];
export let operatorInstructionBlock: Audience['operatorInstructionBlock'];
export let resolveTurnClock: UserContext['resolveTurnClock'];
export let loadAgentUserContext: UserContext['loadAgentUserContext'];
export let formatUserContextForPrompt: UserContext['formatUserContextForPrompt'];
export let resolveBusinessIdentity: Business['resolveBusinessIdentity'];
export let formatBusinessIdentityForPrompt: Business['formatBusinessIdentityForPrompt'];
export let loadBrandContext: Brand['loadBrandContext'];
export let formatBrandContextForPrompt: Brand['formatBrandContextForPrompt'];
export let inboxAutopilotSettings: typeof import('../../_shared/inbox-autopilot.ts').inboxAutopilotSettings;
export let emitFlowEvent: typeof import('../../_shared/flow-events.ts').emitFlowEvent;
export let longTermMemory: AgentMemory;
export let aiCallLogger: AICallLogger;
export let modelHaiku: any;
export let modelOpus: any;

let _initialized = false;

export async function initRuntime() {
  if (_initialized) return;

  // Read here and not at module load: secrets reach the environment when the request starts.
  ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')!;
  if (!ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY must be set');
  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const [credits, prompts, core, auth, skills, flows, client, anthropic, zod, graph, messages, logger, memory, business, audience, autopilot, userContext, brand] = await Promise.all([
    import('../../_shared/credit-utils.ts'),
    import('../../_shared/prompt-utils.ts'),
    import('../../_shared/langgraph-core.ts'),
    import('../../_shared/auth.ts'),
    import('../../_shared/skills-loader.ts'),
    import('../../_shared/flow-events.ts'),
    import('@supabase/supabase-js'),
    import('@langchain/anthropic'),
    import('zod'),
    import('@langchain/langgraph'),
    import('@langchain/core/messages'),
    import('../../_shared/ai-logger.ts'),
    import('../../_shared/agent-memory.ts'),
    import('../../_shared/business-identity.ts'),
    import('../../_shared/customer-audience.ts'),
    import('../../_shared/inbox-autopilot.ts'),
    import('../../_shared/agent-user-context.ts'),
    import('../../_shared/brand-context.ts'),
  ]);

  ({ debitAgentChatTurn, refundAgentChatTurn, getAgentTurnCost } = credits);
  ({
    getAgentSystemPrompt, getSharedOperatingDoctrine, getSharedReplyStyle, loadPrompt, tryLoadPrompt, renderPromptTemplate,
  } = prompts);
  ({
    authenticate, authFailureStatus, isAdminAccess, isPlatformOperator, userHasWorkspaceCapability,
    isPartnerApiKeyAccess, isEndpointAllowed,
  } = auth);
  ({ getSkillsForAgent, formatSkillsForSystemPrompt } = skills);
  ({
    clampToolsForCustomer, isCustomerAudience, fenceCustomerMessage, customerAudienceGuardrails, operatorInstructionBlock,
  } = audience);
  ({ resolveTurnClock, loadAgentUserContext, formatUserContextForPrompt } = userContext);
  ({ resolveBusinessIdentity, formatBusinessIdentityForPrompt } = business);
  ({ loadBrandContext, formatBrandContextForPrompt } = brand);
  ({ extractTextContent } = core);
  ({ emitFlowEvent } = flows);
  ({ inboxAutopilotSettings } = autopilot);
  ({ ChatAnthropic } = anthropic);
  ({ z } = zod);
  ({ StateGraph, Annotation, END, START } = graph);
  ({ HumanMessage, AIMessage, SystemMessage } = messages);

  supabase = client.createClient(url, serviceKey);
  aiCallLogger = new logger.AICallLogger(url, serviceKey);
  longTermMemory = new memory.AgentMemory(supabase);

  modelHaiku = new ChatAnthropic({
    model: CLAUDE_HAIKU,
    maxTokens: 4096,
    ...langchainThinking(CLAUDE_HAIKU),
    apiKey: ANTHROPIC_API_KEY,
  });
  // No `temperature`: this model tier refuses sampling parameters. `maxTokens` also covers the
  // model's thinking, so at 4096 a turn can think its whole budget away and return nothing; 8192
  // is sized against AGENT_NODE_TIMEOUT_MS.
  modelOpus = new ChatAnthropic({
    model: MAIN_MODEL,
    maxTokens: 8192,
    apiKey: ANTHROPIC_API_KEY,
  });

  _initialized = true;
}
