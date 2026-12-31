import type { AgentToolEntry } from '../types';

export const PROJECTS_TOOLS: AgentToolEntry[] = [

  // ── Projects (all users) ──────────────────────────────────────────────
  {
    id: 'create_project', name: 'Create Project', category: 'Projects',
    moduleSlug: 'projects',
    desc: 'Create a new project to organize tasks and deliverables.',
    examples: [
      'Create a project called "Athens loft renovation"',
    ],
  },
  {
    id: 'list_my_projects', name: 'My Projects', category: 'Projects',
    moduleSlug: 'projects',
    desc: 'List your projects with status and task counts.',
    examples: [
      'List my projects',
    ],
  },
  {
    id: 'find_project', name: 'Find Project', category: 'Projects',
    moduleSlug: 'projects',
    desc: 'Look up a project by name or id and return its details + tasks.',
    examples: [
      'Find the "Athens loft renovation" project',
    ],
  },
  {
    id: 'add_task', name: 'Add Task', category: 'Projects',
    moduleSlug: 'projects',
    desc: 'Add a task to a project.',
    examples: [
      'Add a task "order material samples" to the Athens loft project',
    ],
  },
  {
    id: 'update_task', name: 'Update Task', category: 'Projects',
    moduleSlug: 'projects',
    desc: 'Mark a project task done, move its date or rename it.',
    examples: [
      'Mark "order material samples" in the Athens loft project as done',
    ],
  },

  // ── AI Assessment — three subjects, three paid modules, shared readers ───
  {
    id: 'assess_project', name: 'Assess Project', category: 'Projects',
    moduleSlug: 'project-assessment',
    desc: 'Analyse a project across setup, commercial, financial, schedule, delivery and client health, then say whether it is on track and what to do first. Costs credits.',
    examples: [
      'Assess the Athens loft renovation',
      'Is the Kavouri villa project on track?',
    ],
  },
  {
    id: 'get_project_assessment', name: 'Latest Project Assessment', category: 'Projects',
    moduleSlug: 'project-assessment',
    desc: 'Read the most recent assessment of a project — verdict, scores, findings and recommended actions. Free.',
    examples: ['What did the last assessment of the Athens loft say?'],
  },
  {
    id: 'assess_finance', name: 'Assess Finance', category: 'Finance',
    moduleSlug: 'finance-assessment',
    desc: 'Analyse the books — configuration, the quote-to-invoice pipeline, margin and cash, obligations, fiscal filing, bank reconciliation and debtors — then say what to fix first. Costs credits.',
    examples: [
      'How are the books doing?',
      'Assess our finances and tell me what to fix first',
    ],
  },
  {
    id: 'get_finance_assessment', name: 'Latest Finance Assessment', category: 'Finance',
    moduleSlug: 'finance-assessment',
    desc: 'Read the most recent assessment of the books — verdict, scores, findings and recommended actions. Free.',
    examples: ['What did the last finance assessment say?'],
  },
  {
    id: 'assess_property', name: 'Assess Property', category: 'Real Estate',
    moduleSlug: 'real-estate-assessment',
    desc: 'Analyse one listing — completeness, pricing against its own history, returns, expiries, condition and whether buyer interest is being answered — then say what to fix first. Costs credits.',
    examples: [
      'Why is the Kavouri villa not selling?',
      'Assess listing REF-104',
    ],
  },
  {
    id: 'get_property_assessment', name: 'Latest Property Assessment', category: 'Real Estate',
    moduleSlug: 'real-estate-assessment',
    desc: 'Read the most recent assessment of a property listing — verdict, scores, findings and recommended actions. Free.',
    examples: ['What did the last assessment of that listing say?'],
  },
  {
    id: 'list_assessment_actions', name: 'Outstanding Actions', category: 'Projects',
    moduleSlug: 'project-assessment',
    desc: 'List what the AI assessments have recommended and what is still open — across projects, the books and property listings, whichever assessment modules this workspace owns. Free.',
    examples: [
      'What do my assessments say I should do?',
      'Show the open assessment actions',
    ],
  },
  {
    id: 'apply_assessment_action', name: 'Action to Task', category: 'Projects',
    moduleSlug: 'project-assessment',
    desc: 'Turn one recommended action into a real task on its project. Free, and safe to retry.',
    examples: ['Add the first recommended action to the task list'],
  },

  // ── Quotes (all users; 0 credits) ─────────────────────────────────
  {
    id: 'create_quote', name: 'Create Quote', category: 'Quotes',
    desc: 'Build a real, editable quote from products (catalog or custom) and generate its branded PDF, opened on the canvas. Saves to the Quotes module.',
    examples: [
      'Create a quote: Tagina 75 sqm at €34/sqm and Keros 18 sqm at €15/sqm',
      'Make a quote for these products for the customer',
    ],
  },
  {
    id: 'pay_bill_via_revolut', name: 'Pay bill via Revolut', category: 'Finance', moduleSlug: 'banking-revolut',
    desc: 'Prepare a Revolut payment for a supplier bill — a draft you approve in the Revolut app (asks to Approve first).',
    examples: ['Pay the Vodafone bill through Revolut'],
  },
  {
    id: 'convert_quote_to_order', name: 'Quote → Order', category: 'Quotes',
    desc: 'Turn a quote into a sales order and its draft pre-invoice, exactly as accepting it in Sales does (asks to Approve first).',
    examples: ['Turn that quote into an order'],
  },
  {
    id: 'add_quote_amendment', name: 'Quote Amendment', category: 'Quotes',
    desc: 'Add items or extras to a quote that is already submitted, sent or accepted, as a separate amendment. The original stays locked as quoted (asks to Approve first).',
    examples: ['The customer wants two more vanities on that accepted quote'],
  },
  {
    id: 'quote_road_freight', name: 'Road Transport', category: 'Quotes',
    desc: 'Price road transport for a quote from the weight of its lines and the carrier price on file, at cost, and add it as an extra (asks to Approve first).',
    examples: ['How much is transport from Italy for this quote?', 'Add transport from Spain to that quote'],
  },
  {
    id: 'raise_quote_request', name: 'Raise Quote Request', category: 'Quotes',
    desc: 'Record an unpriced request for something the catalogue cannot satisfy, so the lead lands in Quotes → Requests instead of dying in the chat. Carries the spec and the contact, never a price.',
    examples: [
      'They want that armchair in linen — we do not stock it. Log the request for them',
      'Raise a quote request for a 3m dining table, contact maria@example.com',
    ],
  },
  {
    id: 'generate_quote_pdf', name: 'Generate Quote PDF', category: 'Quotes',
    desc: 'Generate or regenerate the branded PDF for an existing quote and open it on the canvas.',
    examples: [
      'Regenerate the PDF for that quote',
    ],
  },
  {
    id: 'list_my_quotes', name: 'My Quotes', category: 'Quotes',
    desc: 'List recent quotes with status and totals.',
    examples: [
      'Show my recent quotes',
    ],
  },
];
