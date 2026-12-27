// GENERATED MIRROR of src/config/insightTopics.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** What a "JARVIS Noticed" box is about, and what the user can do about it. Import-free: mirrored to Deno. */
export const INSIGHT_TOPICS = ['overdue_invoices', 'receivables', 'tasks', 'projects', 'inbox', 'quotes', 'catalogue'] as const;
export type InsightTopic = (typeof INSIGHT_TOPICS)[number];

export interface InsightAction {
  ask: string;
  prompt: string;
  open: string;
  to: string;
}

/** Every prompt stops at a draft: sending, paying and closing keep their own approval. */
export const INSIGHT_ACTIONS: Record<InsightTopic, InsightAction> = {
  overdue_invoices: {
    ask: 'Draft reminders', open: 'Open invoices', to: '/finance?tab=ar',
    prompt: 'List my overdue invoices with the customer, the amount and how late each one is. Then draft a short payment reminder for each customer and show me the drafts. Do not send anything.',
  },
  receivables: {
    ask: 'See who owes', open: 'Open invoices', to: '/finance?tab=ar',
    prompt: 'Who owes me money? List each customer with the amount and the due date, and tell me who to contact first.',
  },
  tasks: {
    ask: 'Plan my tasks', open: 'Open tasks', to: '/projects/my-tasks',
    prompt: 'List my open tasks, the late ones first, and suggest the order to do them in. Ask me before you change any date or status.',
  },
  projects: {
    ask: 'Set deadlines', open: 'Open projects', to: '/projects',
    prompt: 'Look at my active projects. Tell me which ones have no deadline or are past it, and suggest a date for each. Ask me before you save anything.',
  },
  inbox: {
    ask: 'Sort my inbox', open: 'Open inbox', to: '/inbox',
    prompt: 'Look at the open conversations in my inbox. Tell me which ones need an answer from me first and why, and which can be closed. Do not reply to or close anything until I say so.',
  },
  quotes: {
    ask: 'Pick quotes to chase', open: 'Open quotes', to: '/quotes',
    prompt: 'Look at my open quotes. Tell me which ones to follow up first, with the customer, the total and how long each has been waiting, and draft a short follow-up for the top three. Do not send anything.',
  },
  catalogue: {
    ask: 'Get me started', open: 'Open Discover', to: '/discover',
    prompt: 'My workspace is almost empty. Tell me the first three things to set up and help me with the first one.',
  },
};
