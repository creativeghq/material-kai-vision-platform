import type { AgentToolEntry } from '../types';

export const JOBS_AND_SIGNALS_TOOLS: AgentToolEntry[] = [

  // ── Job Research (all users; module-gated) ────────────────────────────
  {
    id: 'track_job_search', name: 'Track Job Search', category: 'Job Research',
    moduleSlug: 'job-research',
    desc: 'Create, update, pause, resume, or delete a background job search. Discovers postings across Google Jobs, Perplexity, RSS + career pages with a daily digest.',
    examples: [
      'Track senior Python developer jobs, remote only, daily digest at 9am',
    ],
  },
  {
    id: 'list_my_job_searches', name: 'My Job Searches', category: 'Job Research',
    moduleSlug: 'job-research',
    desc: 'List your active job searches with their cadence and latest match counts.',
    examples: [
      'List my job searches',
    ],
  },
  {
    id: 'find_jobs', name: 'Find Jobs', category: 'Job Research',
    moduleSlug: 'job-research',
    desc: 'Fetch recent matched listings for one of your tracked job searches.',
    examples: [
      'Show me new job matches from this week',
    ],
  },
  {
    id: 'get_job_digest_preview', name: 'Digest Preview', category: 'Job Research',
    moduleSlug: 'job-research',
    desc: "Preview today's consolidated job digest before it's sent.",
    examples: [
      'Preview my job digest for today',
    ],
  },
  {
    id: 'manage_job_sites', name: 'Manage Job Sites', category: 'Job Research',
    moduleSlug: 'job-research', adminOnly: true,
    desc: 'List / add / remove / toggle the platform-wide job-source sites (Perplexity domains, RSS feeds, career pages). Admin-only writes.',
    examples: [
      'Which job boards do you search?',
      'Add kariera.gr to the job search',
    ],
  },

  // ── Signals (#462; module-gated per toolkit) ──────────────────────────
  {
    id: 'find_hiring_companies', name: 'Who Is Hiring', category: 'Signals',
    moduleSlug: 'signals-hiring',
    desc: 'Companies that opened postings for a role, skill or keyword, read from their own public job boards.',
    examples: [
      'Who started hiring an export manager this month?',
      'Which companies in my CRM are hiring for their showroom?',
    ],
  },
  {
    id: 'find_companies_using_technology', name: 'Who Uses a Technology', category: 'Signals',
    moduleSlug: 'signals-technographics',
    desc: 'Companies running a technology (ERP, e-commerce, CAD/BIM, CRM, analytics), detected from job ads and homepages.',
    examples: [
      'Which companies run SoftOne or Entersoft?',
      'Who adopted Shopify in the last 90 days?',
    ],
  },
  {
    id: 'find_companies_in_market', name: 'Who Is In Market', category: 'Signals',
    moduleSlug: 'signals-intent',
    desc: 'Companies whose own hiring says they are in market for a use case: ERP change, e-invoicing, PIM, e-commerce, showrooms, export.',
    examples: [
      'Who is changing ERP right now?',
      'Which companies are building an e-shop?',
    ],
  },
  {
    id: 'company_signals', name: 'Company Signals', category: 'Signals',
    desc: 'Everything known about one company by domain: open roles, detected technologies, intent signals and its careers page.',
    examples: [
      'What signals do we have on refin.it?',
    ],
  },
  {
    id: 'manage_signal', name: 'Saved Signals', category: 'Signals',
    desc: 'Save a standing hiring, technology or intent signal that is checked hourly, list them, pause them, or read their new matches.',
    examples: [
      'Alert me when a company starts hiring a BIM manager',
      'Show the new matches on my signals',
    ],
  },
  {
    id: 'manage_custom_fields', name: 'Custom Fields', category: 'Custom Fields',
    moduleSlug: 'custom-fields',
    desc: 'Your own fields on leads, contacts, companies, deals, quotes, invoices, orders, projects, employees and properties: read or set them, find records by them, see who changed what, and add new fields.',
    examples: [
      'Set the customer tier of Papadopoulos SA to Gold',
      'Which quotes have the installation type set to Outdoor?',
      'Add a dropdown "Lead Temperature" with Hot, Warm and Cold to leads',
    ],
  },
  {
    id: 'describe_signal', name: 'Describe a Signal', category: 'Signals',
    moduleSlug: 'signals-described',
    desc: 'Create a signal from a plain-language description: drafts the rules, tests them on the last 30 days, shows the credit cost, then saves on your say-so.',
    examples: [
      'Alert me when a competitor opens a new showroom in Greece',
      'Watch for companies switching ERP',
    ],
  },
];
