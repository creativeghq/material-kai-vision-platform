import { AGENTS } from '@/components/features/ai/agentToolsCatalog';

/** Lessons from rewritten customer replies hang off this id; it is not an agent-chat agent. */
export const CUSTOMER_REPLY_AGENT = 'inbox-reply';

export const lessonAgentName = (id: string): string =>
  id === CUSTOMER_REPLY_AGENT ? 'Customer Replies' : AGENTS.find((a) => a.id === id)?.name ?? id;

export const lessonAgentOptions = (): Array<{ id: string; name: string }> => [
  ...AGENTS.map((a) => ({ id: a.id, name: a.name })),
  { id: CUSTOMER_REPLY_AGENT, name: 'Customer Replies' },
];

export const LESSON_SIGNAL_LABELS: Record<string, string> = {
  tool_failure: 'A Tool Failed',
  rated_down: 'Thumbs Down',
  rated_up: 'Thumbs Up',
  hedged: 'Could Not Help',
  draft_edited: 'Draft Rewritten',
  platform_fault: 'Platform Fault',
};
