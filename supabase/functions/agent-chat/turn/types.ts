import type { AgentUsage } from '../lib/billing.ts';
import type { OnChunk } from '../tools/binding.ts';

/** Who is on the other end: the operator in their own app, or a stranger in an Inbox thread. */
export type Audience = 'internal' | 'customer';

/** One named tool run without a model call. */
export interface DirectTool {
  name: string;
  input: Record<string, any>;
  autoApproved?: boolean;
}

export interface TurnRequest {
  agentId: string;
  workspaceId: string;
  userId: string;
  userInput: string;
  messages: any[];
  /** This turn's attachments, as data URLs. */
  images: string[];
  documents: string[];
  userRole: string;
  onChunk?: OnChunk;
  /** Catalogue pictures the person pinned as references for image tools. */
  pinnedMaterialImages: string[];
  generationMode?: string;
  conversationId: string | null;
  selectedToolkits: string[] | null;
  directTool: DirectTool | null;
  /** The caller's own session or kai_ key, forwarded so each hop judges the person. */
  userJwt?: string;
  /** Internal and eval callers only. */
  modelOverride: string | null;
  audience: Audience;
  /** Scopes the account tools. Read from the THREAD, never from what the customer wrote. */
  customerThreadId: string | null;
  abortSignal?: AbortSignal;
  clientTimezone: string | null;
  /** An unattended Inbox reply: only then may the agent hand over to a person. */
  inboxAutoReply: boolean;
  turnId: string;
  /** The person's Auto-approve switch. */
  autoApprove: boolean;
}

export interface TurnResult {
  text: string;
  materialResults?: { products: any[] };
  toolResults?: any[];
  generationJob?: any;
  usage?: AgentUsage;
  /** `text` says what went wrong, so nothing billed or remembered may be built on it. */
  failed?: boolean;
  failureCode?: string;
  /** The agent that actually ran: the specialist, when the turn was routed. */
  routedAgentId?: string;
  /** Names of the tools bound this turn, with a short description each. */
  boundTools?: string[];
  lessonsInjected?: number;
  lessonIds?: string[];
}
