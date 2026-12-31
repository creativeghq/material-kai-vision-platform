import type { DbClient } from '../../_shared/supabase-client.ts';
import type { MailActionScope } from '../../_shared/mail-actions.ts';

export type Fields = Record<string, unknown>;

export interface FlowNode {
  id: string;
  type: 'triggerNode' | 'conditionNode' | 'actionNode';
  position: { x: number; y: number };
  data: {
    label: string;
    description?: string;
    category: 'trigger' | 'condition' | 'action';
    triggerType?: string;
    conditionType?: string;
    actionType?: string;
    config: Fields;
  };
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: { x: number; y: number; zoom: number };
}

export interface ExecutionContext {
  trigger: { data: Fields };
  [nodeId: string]: unknown;
}

/** Whose flow is running: it decides the email sender, who pays, and which records an action may touch. */
export interface FlowScope {
  flowId?: string;
  workspaceId: string | null;
  isGlobal: boolean;
  /** Pays for a tenant flow nobody pressed. */
  ownerUserId: string | null;
  /** A raw {{{x}}} in an email body is honoured only for a server-only event. */
  triggerType?: string;
  /** Set when the server raised the event: a person's own `trigger_data` may not point an action at somebody's mail. */
  mail?: MailActionScope;
  /** Channels the EVENT's workspace switched off on this global flow (`workspace_flow_preferences`). */
  mutedActions?: Set<string>;
}

export interface ActionRun {
  supabase: DbClient;
  actionType: string;
  /** As saved. */
  config: Fields;
  /** With every {{path}} filled in. */
  resolved: Fields;
  context: ExecutionContext;
  /** The event's payload. */
  event: Fields;
  userId?: string;
  scope?: FlowScope;
}

export type FlowAction = (run: ActionRun) => Promise<Fields>;

export const skip = (reason: string, more: Fields = {}): Fields => ({ skipped: true, reason, ...more });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export const isPlainObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);

/** A setting as text, or '' when it is missing or its {{path}} did not resolve. */
export function given(v: unknown): string {
  const s = String(v ?? '').trim();
  return s.includes('{{') ? '' : s;
}

/** The flow's own workspace, else the one the event happened in. */
export function actingWorkspaceId({ scope, event }: ActionRun): string | null {
  if (!scope?.isGlobal && scope?.workspaceId) return scope.workspaceId;
  return isUuid(event.workspace_id) ? event.workspace_id : null;
}
