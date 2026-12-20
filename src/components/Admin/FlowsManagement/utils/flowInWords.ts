import type { FlowNodeData, TriggerNodeData, ActionNodeData } from '@/services/flows/types';
import type { MailRuleMailbox } from '@/services/mailRulesApi';
import { flowActionsToSteps, ruleSteps, type MailRuleSpec } from '@/modules/messaging/mailRules';
import { mailboxLabels, ruleInWords } from '@/modules/messaging/mailRuleWords';
import { triggerLabel } from './paletteItems';

export interface FlowInWords { when: string; where: string | null; checks: string[]; then: string[]; asksFirst: boolean }

interface GraphNode { type?: string; data?: unknown }

const MAIL_STEPS = ['forward_message', 'label_message', 'file_supplier_document'];

/** What an email step does, or null for any other action. */
export function mailStepInWords(data: ActionNodeData): string | null {
  if (!MAIL_STEPS.includes(data.actionType)) return null;
  const said = ruleSteps(flowActionsToSteps({ nodes: [{ type: 'actionNode', data }] }) ?? [])[0];
  return said ? said[0].toUpperCase() + said.slice(1) : null;
}

export function flowInWords(nodes: readonly GraphNode[], mailboxes: readonly MailRuleMailbox[], triggerType?: string): FlowInWords {
  const trigger = nodes.find((n) => n.type === 'triggerNode')?.data as TriggerNodeData | undefined;
  const type = trigger?.triggerType ?? triggerType ?? 'manual';
  const isMail = type === 'mail.arrived';
  const rule = isMail ? (trigger?.config as { rule?: MailRuleSpec } | undefined)?.rule : undefined;
  return {
    when: isMail ? ruleInWords(rule) : type === 'manual' ? 'You press Run' : triggerLabel(type),
    where: isMail ? mailboxLabels(rule?.sources ?? ['inbox'], mailboxes).join(', ') : null,
    checks: nodes.filter((n) => n.type === 'conditionNode').map((n) => (n.data as FlowNodeData).label),
    then: nodes.filter((n) => n.type === 'actionNode').map((n) => mailStepInWords(n.data as ActionNodeData) ?? (n.data as FlowNodeData).label),
    asksFirst: !!rule?.ask_first,
  };
}
