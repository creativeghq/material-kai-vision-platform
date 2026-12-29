/** agentToolsCatalog — single source of truth for the agent tool inventory. */
import type { HubId } from '@/config/nav-items';
import type { Capability } from '@/auth/roleCapabilities';

export interface AgentToolEntry {
  id: string;
  name: string;
  desc: string;
  category: string;
  adminOnly?: boolean;
  moduleSlug?: string;
  credits?: number;
  examples?: string[];
  imageRequired?: boolean;
  /**
   * Group this tool with other steps of a multi-step workflow. Tools sharing
   * the same `workflowOf` value render as a numbered strip in the picker
   * with a "Select entire workflow" preset button.
   */
  workflowOf?: string;
  /** 1-based step number within `workflowOf`. Used for ordering + display. */
  workflowStep?: number;
}

export interface AgentDescriptor {
  id: string;
  name: string;
  description: string;
  /** Roles that can invoke this agent. */
  allowedRoles: Array<'viewer' | 'member' | 'admin' | 'owner'>;
  /** Tools available on this agent. */
  tools: AgentToolEntry[];
}

// ─────────────────────────────────────────────────────────────────────
// KAI — material intelligence (search, sub-agents, B2B, SEO, mentions,
// presentation sheets, pricing, generation)
// ─────────────────────────────────────────────────────────────────────

const KAI_TOOLS: AgentToolEntry[] = [
  // ── Search (all users) ────────────────────────────────────────────
  {
    id: 'find_records', name: 'Find a Record', category: 'Search',
    desc: 'Find any record in this workspace by name, title or number — people, companies, contacts, deals, products, projects, moodboards, quotes, orders, invoices, properties, catalogs, blueprints, templates, email templates, past chats and inbox threads. Names and numbers, not content.',
    examples: [
      'Find Tsatsos',
      'Open the Botguard company',
      'Where is the kitchen renovation project?',
    ],
  },
  {
    id: 'my_day', name: 'What Needs Me Today', category: 'Search',
    desc: 'Your day in one read: meetings, appointments, tasks, projects, unpaid invoices, quotes, lead follow-ups, deals and open conversations, with what is late first.',
    examples: [
      'What needs me today?',
      'What is on my calendar this week?',
      'What is late?',
    ],
  },
  {
    id: 'business_performance', name: 'How The Business Is Doing', category: 'Search',
    desc: 'Website visits, Google clicks, calls and WhatsApp clicks, new leads, messages and sales in one read, each with its change and a chart.',
    examples: [
      'How are we doing?',
      'Why do we get fewer calls and messages?',
      'How is our website performing?',
    ],
  },
  {
    id: 'my_agent_lessons', name: 'What I Have Learned', category: 'Search',
    desc: 'The working rules this assistant has learned in your workspace from conversations that went wrong or were corrected. List them, or retire one that is wrong (owner or admin, with your approval).',
    examples: [
      'What have you learned about working with us?',
      'That lesson about quotes is wrong — retire it',
    ],
  },
  {
    id: 'knowledge_base_search', name: 'Knowledge Base', category: 'Search',
    desc: 'Search platform knowledge base documents. Best for "how do we…" / "what is…" questions about the product itself.',
    examples: [
      'Search the KB for "halfvec migration"',
      'How does the 7-vector fusion search work?',
    ],
  },
  {
    id: 'read_document_section', name: 'Read Document Section', category: 'Search',
    desc: 'Read consecutive sections of one knowledge base document in order. Used after a KB search when the answer runs past the section that was found, instead of re-searching with different words.',
    examples: [
      'Read the rest of that section',
      'Show me what comes after that in the same document',
    ],
  },
  {
    id: 'material_search', name: 'Material Search', category: 'Search',
    desc: '7-vector fusion search across the catalog: text + visual + understanding + color + texture + style + material.',
    examples: [
      'Find me 5 cement-based grey tiles for a modern bathroom',
      'Show me sustainable wood materials in green tones',
    ],
  },
  {
    id: 'visual_search', name: 'Visual Search', category: 'Search',
    desc: 'Find similar materials from an attached image (SLIG (SigLIP2)). Requires an image attached to the message.',
    imageRequired: true,
    examples: [
      'Find materials similar to this image',
    ],
  },
  {
    id: 'analyze_inspiration_url', name: 'Inspiration URL', category: 'Search',
    desc: 'Scrape any design webpage, extract color/material/style tokens, then match against the catalog.',
    credits: 1,
    examples: [
      'Analyze this Pinterest pin: https://www.pinterest.com/pin/12345/',
      'Pull design tokens from https://archdaily.com/some-project',
    ],
  },

  // ── Calculators (all users; deterministic, free) ──────────────────
  {
    id: 'calculate_heat_pump_sizing', name: 'Heat-pump Sizer', category: 'Calculators',
    credits: 0,
    desc: 'Estimate the heat-pump capacity (kW) a space needs from area, insulation, climate zone, ceiling height and emitter type. Free, instant, no upstream API.',
    examples: [
      'How big a heat pump do I need for a 120 m² apartment, post-1980, zone C, with fan coils?',
      'Size a heat pump for a 90 m² well-insulated house with underfloor heating in Athens',
    ],
  },
  {
    id: 'calculate_heating_cost_comparison', name: 'Heating Cost Compare', category: 'Calculators',
    credits: 0,
    desc: 'Compare the annual running cost of 6 heating methods (oil, gas, A/C, heat pump, fireplaces) for one dwelling. Free, instant, no upstream API.',
    examples: [
      'Compare heating costs for a 200 m² home at 132 kWh/m²·yr — which is cheapest to run?',
      'Is a heat pump cheaper to run than gas for my 150 m² apartment?',
    ],
  },
  {
    id: 'calculate_interior_design_cost', name: 'Interior Design Cost', category: 'Calculators',
    credits: 0,
    desc: 'Estimate the design fee of an interior design project from its area, property type and package, with the design timeline. Free, instant, no upstream API.',
    examples: [
      'What would a full interior design project cost for an 80 m² apartment?',
      'Compare the interior design packages for a 250 m² restaurant',
    ],
  },
  {
    id: 'calculate_tile_quantity', name: 'Tile Quantity', category: 'Calculators',
    credits: 0,
    desc: 'Work out how many tiles and m² to order from a tile size and an area, with the overage of the laying pattern, and what they cost at a price per m². Free, instant, no upstream API.',
    examples: [
      'How many 60×120 tiles do I need for 25 m² laid diagonally?',
      'What do 18 m² of 20×20 tiles cost at €32 per m², with 10% overage?',
    ],
  },
  {
    id: 'calculate_kitchen_cost', name: 'Kitchen Cost', category: 'Calculators',
    credits: 0,
    desc: 'Price a fitted kitchen from its running metres and finishes, off the live blueprint price list. Lists every model, worktop and add-on with what each costs for that kitchen. Free, instant, no upstream API.',
    examples: [
      'What would a 6 metre kitchen cost with a Fenix front and an HPL worktop?',
      'Price a 4 m kitchen and show me what the worktop upgrades would add',
    ],
  },
  {
    id: 'plan_tile_installation', name: 'Tile Installation', category: 'Calculators',
    credits: 0,
    desc: 'Boxes of a tile product for a floor — from room sizes or the rooms confirmed on a project’s floor plan — via the same derivation a quote line uses, plus adhesive, grout and the laying steps. Free, instant, no upstream API.',
    examples: [
      'How many boxes of Ardenza 60x120 for a 4 x 3.2 m kitchen and a 2 x 5 m hall?',
      'Tile the rooms on the Papadopoulos project floor plan with Bonn 60x60 in herringbone',
    ],
  },
  {
    id: 'estimate_project_plan', name: 'Renovation Estimate', category: 'Calculators',
    credits: 0,
    desc: 'Price the full scope of works for a renovation (full home, bathroom, repaint) off the live platform price lists, section by section. Free, instant, no upstream API.',
    examples: [
      'What would a full renovation of an 85 m² apartment with one bathroom cost?',
      'Estimate a bathroom renovation with 5 m² of floor and 20 m² of wall tiles',
    ],
  },

  // ── Mention monitoring (all users; module-gated; per-tool credits) ─
  {
    id: 'track_product_mentions', name: 'Track Mentions', category: 'Mentions',
    moduleSlug: 'mention-monitoring',
    desc: 'Start or stop persistent mention monitoring on a product. Discovers mentions across news, blogs, RSS, YouTube + LLM responses.',
    examples: [
      'Start tracking mentions for product 12345',
    ],
  },
  {
    id: 'get_mention_summary', name: 'Mention Summary', category: 'Mentions',
    moduleSlug: 'mention-monitoring',
    desc: 'Pull the rolling 7d/30d snapshot of mentions for a product (count, sentiment, top outlets).',
    examples: [
      'Show me the last 30 days of mentions for product 12345',
    ],
  },
  {
    id: 'check_llm_visibility', name: 'LLM Visibility', category: 'Mentions',
    moduleSlug: 'mention-monitoring', credits: 2,
    desc: 'Check share-of-voice across Haiku, GPT-4o-mini, Gemini Flash, Sonar. Set force_run:true to fire a fresh probe (15 cr).',
    examples: [
      'What\'s our LLM visibility for product 12345?',
      'Run a fresh LLM probe for the Flobali brand',
    ],
  },
  {
    id: 'propose_brand_change', name: 'Propose a Brand Change', category: 'Brand',
    desc: 'Propose a change to the brand profile every agent writes from — positioning, ideal customer, messaging pillars, hypotheses, voice, words to avoid. A workspace admin approves it before it applies.',
    examples: [
      'Mentions keep calling us "cheap" — propose adding it to the words to avoid',
      'Propose a messaging pillar about same-week delivery to Thessaloniki',
    ],
  },
  {
    id: 'find_negative_mentions', name: 'Negative Mentions', category: 'Mentions',
    moduleSlug: 'mention-monitoring',
    desc: 'List recent negative-sentiment mentions for a product. Use for reputation triage.',
    examples: [
      'Show me negative mentions for product 12345 in the last 30d',
    ],
  },

  // ── Price Monitoring (all users; module-gated; internal flow unmetered) ──
  {
    id: 'track_product_prices', name: 'Track Prices', category: 'Price Monitoring',
    moduleSlug: 'price-monitoring',
    desc: 'Start or stop competitor price monitoring on a product. Starting runs the first discovery refresh across retailers.',
    examples: [
      'Start tracking competitor prices for product 12345',
    ],
  },
  {
    id: 'get_price_summary', name: 'Price Summary', category: 'Price Monitoring',
    moduleSlug: 'price-monitoring',
    desc: 'Show the current cheapest verified price + the discovered retailer list for a product.',
    examples: [
      'What are competitors charging for product 12345?',
    ],
  },

  // ── Email Marketing (module + entitlement gated; draft-only) ──────────
  {
    id: 'manage_email_campaign', name: 'Email Campaigns', category: 'Email Marketing',
    moduleSlug: 'email-marketing',
    desc: 'List email campaigns/templates, compose a DRAFT campaign, write its subject, preview text and body outline, and check it before sending. Sending asks for your approval.',
    examples: [
      'Draft a campaign to my architects category using the spring promo template',
      'Write the subject and preview text for my spring campaign',
      'Is my spring campaign ready to send?',
      'List my email campaigns',
    ],
  },

  // ── Finance (module + entitlement gated; read-only) ──────────────────
  {
    id: 'manage_finance', name: 'Finance', category: 'Finance',
    moduleSlug: 'sales-finance',
    desc: 'Read finance data: list invoices (recent / per-customer / unpaid) and a customer\'s open A/R balance. Read-only — issuing invoices stays on the Finance page.',
    examples: [
      'What does ACME owe us?',
      'Show me unpaid invoices',
    ],
  },

  // ── CRM (workspace-scoped) ────────────────────────────────────────────
  {
    id: 'customer_health', name: 'Customer Health', category: 'CRM',
    moduleSlug: 'crm',
    desc: 'One customer, every signal: order value against the previous window, whether they are waiting on a reply from us, money outstanding and overdue, and what we have open with them. Each signal carries its own verdict and its own status, so \'nothing billed yet\' is never reported as \'owes nothing\'.',
    examples: [
      'How is Trendafil doing?',
      'Should I call ACME?',
      'Which of our customers are we at risk of losing?',
    ],
  },
  {
    id: 'manage_deal', name: 'Deal Pipeline', category: 'CRM',
    moduleSlug: 'deals',
    desc: 'The deal pipeline for every deal type — list open deals, read the weighted forecast, create a deal for a contact, move one to a stage by name, or mark it lost. Stages differ per deal type and are read from the data.',
    examples: [
      'What is in the pipeline?',
      "What's our weighted forecast?",
      'Create a construction deal for Trendafil worth 24000',
      'Move that deal to Estimate',
    ],
  },
  {
    id: 'manage_leads', name: 'Leads', category: 'CRM',
    moduleSlug: 'crm',
    desc: 'Enquiries not yet converted: which to chase today (follow-up or task due), set a follow-up with a note, change status or owner, add and tick off tasks, and schedule up to five follow-up messages from a saved snippet that stop when they reply (asks before sending).',
    examples: [
      'Which leads should I chase today?',
      'Follow up with Maria Papadopoulou on Friday: send the revised quote',
      'Add a task to the Kalamaki villa lead: send samples by Thursday',
      'Schedule the price-reminder snippet to Nikos in 3 days and again a week later',
    ],
  },
  {
    id: 'create_company_from_vat', name: 'Company from VAT', category: 'CRM',
    moduleSlug: 'crm',
    desc: 'Add a company to the CRM from a VAT / ΑΦΜ number — looks it up on ΑΑΔΕ (Greek) or VIES (EU) for the legal name + address, then creates it via crm-api.',
    examples: [
      'Add ΑΦΜ 094014201 to the CRM',
      'Create a company from VAT DE811128135',
    ],
  },

  // ── Contracts & e-signature (module + entitlement gated; send confirm-gated) ──
  {
    id: 'manage_contracts', name: 'Contracts', category: 'Contracts',
    moduleSlug: 'contracts',
    desc: 'List contracts and send a draft for e-signature (sending asks for Approve/Decline first).',
    examples: [
      'List our draft contracts',
      'Send contract … for signature',
    ],
  },

  // ── Customer Inbox (module + entitlement gated; customer-facing reply confirm-gated) ──
  {
    id: 'mail_search', name: 'Search mail', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Find threads across the workspace Inbox (email, WhatsApp, social) and, for the platform operator, Gmail and Viber.',
    examples: ['Find the email from Keros about the June invoice', 'Unread emails with attachments this week'],
  },
  {
    id: 'mail_read', name: 'Read a thread', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Read a found thread — senders, dates, bodies and every attached file.',
    examples: ['Open that email and tell me what they want'],
  },
  {
    id: 'mail_attachment', name: 'Read an attachment', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Transcribe a PDF, image or text attachment, or read a supplier invoice into bill fields.',
    examples: ['What does the PDF they sent say?', 'Read the invoice attached to that email'],
  },
  {
    id: 'mail_book_bill', name: 'Book bill from email', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Book an emailed supplier invoice as a bill, with the file attached (asks to Approve first).',
    examples: ['Book the invoice from that email as a supplier bill'],
  },
  {
    id: 'mail_reply', name: 'Reply to mail', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Reply from Gmail or on the Inbox conversation\'s channel (asks to Approve first).',
    examples: ['Reply that we will deliver on Friday'],
  },
  {
    id: 'mail_update', name: 'Tidy a thread', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Archive, mark read, star, label, done, delete (Gmail Bin, verified) or restore.',
    examples: ['Archive that thread', 'Delete the spam from that sender'],
  },
  {
    id: 'mail_sender_to_crm', name: 'Add sender to CRM', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Add whoever wrote a thread to the CRM (reuses an existing contact) and link the thread.',
    examples: ['Add the sender of that email to the CRM'],
  },
  {
    id: 'mail_rules', name: 'Email rules', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Make a rule from a sentence, see and pause rules, and decide the emails waiting for approval.',
    examples: ['When an invoice arrives from outside Greece, send it to my accountant', 'Which emails are waiting for my approval?'],
  },
  {
    id: 'mail_templates', name: 'Message templates', category: 'Mail', moduleSlug: 'inbox',
    desc: 'Find, save and change the ready-made texts you insert into emails, WhatsApp and web forms.',
    examples: ['Save that reply as a template called Delivery Times', 'Which templates do I have about returns?'],
  },
  {
    id: 'manage_inbox', name: 'Inbox', category: 'Inbox',
    moduleSlug: 'inbox',
    desc: 'List customer conversations, reply to one (a customer-facing reply asks for Approve/Decline first), or ask a question of a spreadsheet a customer or supplier sent.',
    examples: [
      'Show my open customer conversations',
      'Reply to that thread …',
      'What is the total of the price list they sent in that conversation?',
    ],
  },

  {
    id: 'google_ads_account', name: 'Google Ads Account', category: 'Google Ads',
    moduleSlug: 'google-ads',
    desc: 'Which Google Ads account is connected, its daily budget ceiling, and the location and language lookups a draft needs.',
    examples: ['Is Google Ads connected?', 'Show my campaign drafts'],
  },
  {
    id: 'google_ads_report', name: 'Google Ads Report', category: 'Google Ads',
    moduleSlug: 'google-ads',
    desc: 'Live cost, clicks, conversions and impression share by campaign, ad group, keyword, ad or search term.',
    examples: ['How did my campaigns do this month?', 'Which search terms cost the most?'],
  },
  {
    id: 'google_ads_audit', name: 'Google Ads Audit', category: 'Google Ads',
    moduleSlug: 'google-ads',
    desc: 'Checks tracking, wasted spend, blocked keywords, budget and ad quality; each check passes, fails or is reported unknown.',
    examples: ['Audit my Google Ads account'],
  },
  {
    id: 'google_ads_draft_campaign', name: 'Google Ads Campaign Draft', category: 'Google Ads',
    moduleSlug: 'google-ads',
    desc: 'Writes a Search campaign draft (keywords, ads, budget, targeting) and checks it against Google\'s rules. Nothing reaches Google.',
    examples: ['Draft a search campaign for my porcelain tiles page'],
  },
  {
    id: 'manage_google_ads', name: 'Google Ads Changes', category: 'Google Ads',
    moduleSlug: 'google-ads',
    desc: 'Launches a draft paused, enables or pauses campaigns, changes budgets, keywords and negatives. Every change asks for Approve/Decline first.',
    examples: ['Launch that draft', 'Pause the brand campaign', 'Add those search terms as negatives'],
  },

  {
    id: 'manage_creative', name: 'Creative Studio', category: 'Creative Studio',
    moduleSlug: 'creative-studio',
    desc: 'Turns a campaign brief into a plan of captions, images, branded creatives (logo, headline, price on the image) and videos with a credit estimate, then generates it as draft posts once you approve.',
    examples: ['Make a product video with its price for Instagram', 'Plan an Instagram campaign for our new porcelain series', 'Show my campaign plans', 'What is in my brand?'],
  },

  // ── Reviews (module-gated; per-user via RLS; public reply confirm-gated) ──
  {
    id: 'manage_reviews', name: 'Reviews', category: 'Reviews',
    moduleSlug: 'reviews',
    desc: 'List reviews written about you and post a public reply (a reply asks for Approve/Decline first).',
    examples: [
      'Show reviews I haven\'t replied to',
      'Reply to that review …',
    ],
  },

  // ── Appointments / meetings (crm module + entitlement gated; per-user via RLS) ──
  {
    id: 'manage_showroom_scenes', name: 'Showroom Scenes', category: 'Showroom Scenes',
    moduleSlug: 'showroom-scenes',
    desc: 'List your showroom scenes with their rendered finishes and public links, and publish or unpublish one after you approve.',
    examples: [
      'Which showroom scenes do I have?',
      'Publish my bathroom showroom scene',
    ],
  },
  {
    id: 'manage_appointments', name: 'Appointments', category: 'Appointments',
    moduleSlug: 'crm',
    desc: 'List upcoming appointments and schedule new ones with optional email/WhatsApp reminders to yourself.',
    examples: [
      'What appointments do I have this week?',
      'Schedule a site visit next Tuesday at 3pm and remind me an hour before',
    ],
  },

  // ── Messaging / WhatsApp (module + entitlement gated; send confirm-gated) ──
  {
    id: 'manage_messaging', name: 'WhatsApp', category: 'Messaging',
    moduleSlug: 'messaging',
    desc: 'List connected WhatsApp channels and send a message (sending asks for Approve/Decline first).',
    examples: [
      'What WhatsApp numbers do we have connected?',
      'Send a WhatsApp to +30691… saying the order is ready',
    ],
  },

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
      'Alert me when a tile company opens a new showroom in Greece',
      'Watch for companies switching ERP',
    ],
  },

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
      'Add a task "order travertine samples" to the Athens loft project',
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
      'Raise a quote request for a 3m oak table, contact maria@example.com',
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

  // ── SEO research (all users; 0 user credits) ──────────────────────
  {
    id: 'seo_research_keyword', name: 'SEO Research', category: 'SEO Research',
    desc: 'Full SERP research for one keyword: AI Overview, featured snippet, top organic, PAA, related searches, video carousel, knowledge graph state.',
    examples: [
      'Research the keyword "porcelain tile installation" in the UK',
      'What does Google show for "recycled concrete aggregates"?',
      'Audit "Flobali tiles" — include a domain snapshot for flobali.gr',
    ],
  },
  {
    id: 'seo_keyword_difficulty', name: 'Keyword Difficulty', category: 'SEO Research',
    desc: 'Bulk-score SEO ranking difficulty (0–100) for up to 1000 keywords in one call.',
    examples: [
      'What\'s the SEO difficulty of these 50 keywords I have in mind?',
    ],
  },
  {
    id: 'seo_keyword_suggestions', name: 'Keyword Suggestions', category: 'SEO Research',
    desc: 'Phrase-match keyword expansion. Returns up to 1000 keywords containing the seed phrase, with volume + competition.',
    examples: [
      'Expand "travertine sealer" — give me 50 suggestions with volume',
    ],
  },
  {
    id: 'seo_search_intent', name: 'Search Intent', category: 'SEO Research',
    desc: 'Bulk-classify keyword intent (informational / navigational / commercial / transactional).',
    examples: [
      'Classify the intent for these 30 keywords',
    ],
  },
  {
    id: 'seo_keyword_overview', name: 'Keyword Overview', category: 'SEO Research',
    desc: 'Single-call keyword overview: volume, KD, intent, CPC, monthly searches history. Bulk up to 700 keywords.',
    examples: [
      'Give me a full overview for these 20 keywords',
    ],
  },
  {
    id: 'seo_serp_audit', name: 'SERP Audit', category: 'SEO Research',
    desc: 'Fetch the raw, complete Google SERP for a keyword — every block type (organic, PAA, AI Overview, featured snippet, video, news, KG, paid, shopping).',
    examples: [
      'Pull the full SERP for "buy tile online"',
    ],
  },
  {
    id: 'seo_serp_content_analysis', name: 'Ranking Page Ranges', category: 'SEO Research',
    credits: 0,
    desc: 'What the pages that rank for a keyword look like: word count, headings, images and tables as ranges, the terms most of them use and the questions they answer. Read from research already run.',
    examples: [
      'How long are the pages that rank for porcelain tiles?',
      'Which terms do the ranking pages for bathroom tiles all use?',
    ],
  },
  {
    id: 'seo_score_url', name: 'Page Score', category: 'SEO Research',
    credits: 1,
    desc: 'Score a page that is already live — the same 23-category content analysis and AI-citation (GEO) score we run on our own drafts. Plan-dependent checks are skipped and listed, because a live page has no article plan.',
    examples: [
      'Score https://materialshub.gr/materials/porcelain-tiles',
      'How good is https://example.com/guide for the keyword porcelain tile thickness',
    ],
  },
  {
    id: 'seo_presence_plan', name: 'Presence Plan', category: 'SEO Research',
    desc: 'Where the brand shows up on YouTube, Reddit, Pinterest and Trustpilot for the site\'s top queries, and what to do on each: threads to answer, videos to make, a profile to claim. Saved under Website → AI Citations.',
    examples: [
      'Where are we on YouTube, Reddit and Trustpilot?',
      'Build a presence plan for our website',
    ],
  },
  {
    id: 'seo_page_review', name: 'Page Review', category: 'SEO Research',
    credits: 10,
    desc: 'Review one page of your own website: what the crawl read, what Google shows it for and its on-page audit, then a proposed title, meta description, H1, content gaps and internal links. Saved on the page; the next crawl marks a proposal applied when it sees it live.',
    examples: [
      'Review https://materialshub.gr/materials/porcelain-tiles',
      'What should I change on our bathroom tiles page?',
    ],
  },
  {
    id: 'seo_audit_url', name: 'URL Audit', category: 'SEO Research',
    desc: 'Audit any public URL — Lighthouse (perf / a11y / best-practices / SEO scores) + on-page issues + content parsing. Works on competitor pages too.',
    examples: [
      'Audit https://flobali.gr/products/porcelain-12mm',
      'Lighthouse audit https://carrelagedirect.fr',
    ],
  },

  // ── SEO domain intel ──────────────────────────────────────────────
  {
    id: 'seo_domain_snapshot', name: 'Domain Snapshot', category: 'SEO Domain',
    desc: 'Domain-level SEO snapshot: rank, organic ranking-keyword count, est. monthly traffic, referring domains, total backlinks.',
    examples: [
      'What\'s the SEO snapshot for flobali.gr?',
    ],
  },
  {
    id: 'seo_ranked_keywords', name: 'Ranked Keywords', category: 'SEO Domain',
    desc: 'Every keyword the domain currently ranks for — with rank position, volume, and estimated traffic share.',
    examples: [
      'What does flobali.gr rank for in Greece?',
    ],
  },
  {
    id: 'seo_domain_competitors', name: 'Domain Competitors', category: 'SEO Domain',
    desc: 'Top organic competitors for a domain — domains ranking on the same keyword set.',
    examples: [
      'Who competes with flobali.gr?',
    ],
  },
  {
    id: 'seo_keyword_gap', name: 'Keyword Gap', category: 'SEO Domain',
    desc: 'Keywords where COMPETITOR ranks but YOU do not — pure content-gap delta. Highest-leverage tool for finding what to write next.',
    examples: [
      'Find keyword gaps between flobali.gr and carrelagedirect.fr',
    ],
  },
  {
    id: 'seo_traffic_estimation', name: 'Traffic Estimation', category: 'SEO Domain',
    desc: 'Bulk-estimate monthly organic + paid traffic for up to 1000 domains in one call.',
    examples: [
      'Estimate monthly traffic for these 5 brand domains',
    ],
  },
  {
    id: 'seo_subdomains', name: 'Subdomains', category: 'SEO Domain',
    desc: 'List indexed subdomains of a target domain with their organic-ranking metrics.',
    examples: [
      'Show me all subdomains of shopify.com',
    ],
  },
  {
    id: 'seo_relevant_pages', name: 'Top Pages', category: 'SEO Domain',
    desc: 'Top-ranking pages of a domain by traffic share. Use to identify which page templates perform best.',
    examples: [
      'What are the top-traffic pages on flobali.gr?',
    ],
  },
  {
    id: 'seo_categories_for_domain', name: 'Domain Categories', category: 'SEO Domain',
    desc: 'What Google Ads categories the algorithm associates with a domain.',
    examples: [
      'What categories does Google associate with flobali.gr?',
    ],
  },

  // ── SEO backlinks ─────────────────────────────────────────────────
  {
    id: 'seo_backlinks_summary', name: 'Backlinks Summary', category: 'SEO Backlinks',
    desc: 'Backlinks overview: total backlinks, referring domains + TLDs, anchors, spam score, trust flow.',
    examples: [
      'Backlinks summary for flobali.gr',
    ],
  },
  {
    id: 'seo_backlinks_anchors', name: 'Anchor Texts', category: 'SEO Backlinks',
    desc: 'Top anchor texts pointing to a domain. Reveals brand-mention vs over-optimised patterns.',
    examples: [
      'Top anchor texts pointing to flobali.gr',
    ],
  },
  {
    id: 'seo_referring_domains', name: 'Referring Domains', category: 'SEO Backlinks',
    desc: 'List domains linking to a target. Use for backlink-profile analysis.',
    examples: [
      'List the domains linking to flobali.gr',
    ],
  },

  // ── SEO OnPage / site crawl ───────────────────────────────────────
  {
    id: 'seo_site_crawl_start', name: 'Site Crawl Start', category: 'SEO OnPage',
    desc: 'Kick off a full DataForSEO OnPage crawl of a domain (up to 1000 pages). Returns task_id immediately.',
    examples: [
      'Crawl flobali.gr (up to 100 pages)',
    ],
  },
  {
    id: 'seo_site_crawl_status', name: 'Site Crawl Status', category: 'SEO OnPage',
    desc: 'Poll a running site-crawl by task_id. Returns crawl_progress, page metrics, broken links, redirect chains, duplicate titles.',
    examples: [
      'Check the status of crawl task abc-123',
    ],
  },

  // ── SEO content + analytics ───────────────────────────────────────
  {
    id: 'seo_content_sentiment', name: 'Content Sentiment', category: 'SEO Content',
    desc: 'Sentiment distribution across all open-web mentions of a keyword.',
    examples: [
      'What\'s the sentiment around "Flobali tiles" on the open web?',
    ],
  },
  {
    id: 'seo_domain_technologies', name: 'Tech Stack', category: 'SEO Content',
    desc: 'Tech stack identification — CMS, analytics, CDN, JS frameworks, e-commerce platform, marketing tools.',
    examples: [
      'What tech stack does flobali.gr use?',
    ],
  },
  {
    id: 'seo_domain_whois', name: 'Domain WHOIS', category: 'SEO Content',
    desc: 'Domain WHOIS data + age + registrar.',
    examples: [
      'Show WHOIS for flobali.gr',
    ],
  },
  {
    id: 'seo_historical_serps', name: 'Historical SERPs', category: 'SEO Content',
    desc: 'Historical SERP snapshots for a keyword. Track how positions changed over time.',
    examples: [
      'Show historical SERPs for "porcelain tile" between 2025-01 and 2025-12',
    ],
  },
  {
    id: 'seo_ai_keyword_volume', name: 'AI Search Volume', category: 'SEO Content',
    desc: 'LLM-search keyword volume — how often a query is asked of AI engines (different from Google Ads volume).',
    examples: [
      'AI search volume for these 20 keywords',
    ],
  },

  // ── SEO multi-engine ──────────────────────────────────────────────
  {
    id: 'seo_llm_mentions_search', name: 'LLM Mentions', category: 'SEO Multi-Engine',
    desc: 'DataForSEO native LLM-mention search. Pages and domains LLMs cite when answering questions about a keyword.',
    examples: [
      'What pages do LLMs cite for "recycled concrete aggregates"?',
    ],
  },
  {
    id: 'seo_youtube_search', name: 'YouTube Search', category: 'SEO Multi-Engine',
    desc: 'YouTube organic search — top videos for a keyword with view counts, channel, duration.',
    examples: [
      'YouTube search for "porcelain tile installation"',
    ],
  },
  {
    id: 'seo_local_pack', name: 'Local Pack', category: 'SEO Multi-Engine',
    desc: 'Google Maps 3-pack for a keyword in a specific country. Use for local SEO research.',
    examples: [
      'Local pack for "tile shop in Athens"',
    ],
  },
  {
    id: 'seo_google_trends', name: 'Google Trends', category: 'SEO Multi-Engine',
    desc: 'Google Trends interest-over-time + regional breakdown for up to 5 keywords.',
    examples: [
      'Google Trends for "travertine" over the past 12 months',
    ],
  },

  // ── SEO niche ─────────────────────────────────────────────────────
  {
    id: 'seo_amazon_asin', name: 'Amazon ASIN', category: 'SEO Niche',
    desc: 'Amazon SEO — list every keyword an ASIN ranks for, with rank and volume.',
    examples: [
      'What does ASIN B07ZPKBL9V rank for on Amazon?',
    ],
  },
  {
    id: 'seo_app_keywords', name: 'App Keywords', category: 'SEO Niche',
    desc: 'Mobile-app SEO — keywords a Google Play / Apple App Store app ranks for.',
    examples: [
      'ASO keywords for app com.figma.figma on Google Play',
    ],
  },
  {
    id: 'seo_trustpilot_search', name: 'Trustpilot Search', category: 'SEO Niche',
    desc: 'Find Trustpilot business listings with ratings + review counts.',
    examples: [
      'Trustpilot listings for "Flobali"',
    ],
  },
  {
    id: 'seo_pinterest_search', name: 'Pinterest Search', category: 'SEO Niche',
    desc: 'Pinterest pin/board search for a keyword. Surfaces visual-trend signal.',
    examples: [
      'Pinterest search for "Mediterranean kitchen"',
    ],
  },
  {
    id: 'seo_reddit_search', name: 'Reddit Search', category: 'SEO Niche',
    desc: 'Reddit thread search for a keyword. Surfaces real user discussion + pain points.',
    examples: [
      'Reddit threads about "best porcelain tile installer"',
    ],
  },

  // ── SEO composite audits ──────────────────────────────────────────
  {
    id: 'seo_site_review', name: 'Site Review', category: 'SEO Composite',
    desc: 'Multi-section domain audit: rank overview + top ranking keywords + competitors + backlinks summary + top anchors. ONE tool call.',
    examples: [
      'Run a full site review of flobali.gr',
    ],
  },
  {
    id: 'seo_brand_search_audit', name: 'Brand Search Audit', category: 'SEO Composite',
    desc: 'SERP audit for "{brand}" query. Surfaces Knowledge Panel, AI Overview brand mention, organic listings, paid bids on own brand.',
    examples: [
      'Run a brand-search audit for "Flobali"',
    ],
  },

  // ── Sub-agents (admin/owner only) ─────────────────────────────────
  {
    id: 'research_analysis', name: 'Research Sub-agent', category: 'Sub-Agents',
    adminOnly: true,
    desc: 'Deep-research sub-agent. Use for multi-step open-ended research questions.',
    examples: [
      'Run a deep research analysis on the EU Green Deal\'s impact on construction materials',
    ],
  },
  {
    id: 'analytics_analysis', name: 'Analytics Sub-agent', category: 'Sub-Agents',
    adminOnly: true,
    desc: 'Analytics sub-agent. Use for queries about platform usage / metric breakdowns.',
    examples: [
      'How many active subjects do we have in mention monitoring this week?',
    ],
  },
  {
    id: 'business_analysis', name: 'Business Sub-agent', category: 'Sub-Agents',
    adminOnly: true,
    desc: 'Business sub-agent. Use for revenue / customer / GMV-style questions.',
    examples: [
      'Break down our top 10 customers by quote value this quarter',
    ],
  },
  {
    id: 'product_analysis', name: 'Product Sub-agent', category: 'Sub-Agents',
    adminOnly: true,
    desc: 'Product sub-agent. Use for catalog-wide questions.',
    examples: [
      'Show me products with no images and incomplete spec extraction',
    ],
  },

  // ── B2B Research (admin/owner only) ───────────────────────────────
  {
    id: 'b2b_research_validate', name: 'Validate Research', category: 'B2B Research',
    adminOnly: true,
    desc: 'Second-source a company search that already ran: same query, different provider, and a check of which domains actually resolve.',
    examples: [
      'Validate that company search',
      'What might we be missing from those results?',
    ],
  },
  {
    id: 'b2b_company_search', name: 'Company Search', category: 'B2B Research',
    adminOnly: true,
    desc: 'Find companies of a chosen type — manufacturers, distributors, importers, stock traders, retailers, installers — in target markets, each proven from its own website.',
    examples: [
      'Find tile stock and surplus traders in Italy',
      'Find bathroom-furniture distributors in Romania',
    ],
  },
  {
    id: 'b2b_manufacturer_search', name: 'Manufacturer Search', category: 'B2B Research',
    adminOnly: true,
    desc: 'Company Search pinned to manufacturers. Kept as an alias while callers move to Company Search.',
    examples: [
      'Find me 10 porcelain tile manufacturers in Spain',
      'Search for kitchen-cabinet factories in Italy',
    ],
  },
  {
    id: 'company_website_scrape', name: 'Website Scrape', category: 'B2B Research',
    adminOnly: true,
    desc: 'Scrape a company website to extract address, phone, email, products.',
    examples: [
      'Scrape https://example-factory.com',
    ],
  },
  {
    id: 'scrape_materials_from_url', name: 'Scrape Materials from URL', category: 'B2B Research',
    adminOnly: true,
    desc: 'Scrape a supplier page and extract the materials on it (name, price, properties).',
    examples: [
      'Scrape the materials from https://example-supplier.com/collections/porcelain',
    ],
  },
  {
    id: 'suggest_extraction_fields', name: 'Suggest Extraction Fields', category: 'B2B Research',
    adminOnly: true,
    desc: 'Inspect a page and suggest which fields are worth extracting from it.',
    examples: [
      'What fields should we extract from https://example-supplier.com/product/123 ?',
    ],
  },
  {
    id: 'company_enrichment', name: 'Company Enrichment', category: 'B2B Research',
    adminOnly: true,
    desc: 'Apollo.io company data — employees, revenue, funding, tech.',
    examples: [
      'Enrich data for example.com',
    ],
  },
  {
    id: 'contact_discovery', name: 'Contact Discovery', category: 'B2B Research',
    adminOnly: true,
    desc: 'Find + verify contact emails for a company.',
    examples: [
      'Find decision-maker emails at example.com',
    ],
  },
  {
    id: 'email_validate', name: 'Email Validate', category: 'B2B Research',
    adminOnly: true,
    desc: 'ZeroBounce email validation — check deliverability, role, disposable.',
    examples: [
      'Validate alex@example.com',
    ],
  },
  {
    id: 'company_registry_lookup', name: 'Registry Lookup', category: 'B2B Research',
    adminOnly: true, credits: 0,
    desc: 'Official public registries — GLEIF worldwide, plus the national register for CZ, EE, FI, FR, PL, RO, SK. '
      + 'Legal name, registration number, registered address, activity code, still-active. Free: no key, no credits.',
    examples: [
      'Look up Ceramika Paradyż in the official registries',
      'Is VITKOVICE HEAVY MACHINERY a real registered company in CZ?',
      'Check Hoganas Ceramique France in the French register',
    ],
  },
  {
    id: 'industrial_facility_search', name: 'Find Factories', category: 'B2B Research',
    adminOnly: true, credits: 0,
    desc: 'EU Industrial Emissions Database — real production plants by sector and country '
      + '(ceramics, glass, cement, stone, steel, wood panels). Returns the PLANT, not the registered '
      + 'office. Free: no key, no credits.',
    examples: [
      'Find ceramic tile factories in Poland',
      'Which glass plants are there in Greece?',
    ],
  },
  {
    id: 'save_to_crm', name: 'Save to CRM', category: 'B2B Research',
    adminOnly: true,
    desc: 'Persist a discovered company / contact to the CRM.',
    examples: [
      'Save the last manufacturer to CRM',
    ],
  },

  // ── SEO Article Pipeline (admin/owner only) ───────────────────────
  {
    id: 'create_seo_article', name: 'Full SEO Pipeline', category: 'SEO Article',
    credits: 30,
    desc: 'The one way to write an article: keyword research → reading our own pages on the topic → plan → write → editor review → analysis report. Returns article_id immediately, processes in background.',
    examples: [
      'Generate a complete SEO article for "recycled concrete aggregates" targeting the UK market',
    ],
  },
  {
    id: 'seo_keyword_research', name: 'Article: Research', category: 'SEO Article',
    credits: 18,
    desc: 'Standalone DataForSEO keyword research with content analysis. Writing an article does its own research.',
  },
  {
    id: 'seo_content_analyzer', name: 'Article: Analyze', category: 'SEO Article',
    desc: 'Score an article against the SEO + GEO checks and list issues; it does not change the article.',
  },

  // ── Background + admin ────────────────────────────────────────────
  {
    id: 'workspace_capabilities', name: 'What This Workspace Can Do', category: 'Admin',
    adminOnly: true,
    desc: 'The capability ledger: every feature with a status — working, no_data (nothing configured), failed (the upstream refused; UNKNOWN, not zero), never_run, not_connected, not_entitled — and the stated reason.',
    examples: [
      'What can this workspace actually do?',
      'What is broken or not set up?',
    ],
  },
  {
    id: 'dispatch_background_task', name: 'Background Task', category: 'Admin',
    adminOnly: true,
    desc: 'Dispatch a long-running task to MIVAA (>25s).',
  },
  {
    id: 'price_lookup', name: 'Price Lookup', category: 'Admin',
    adminOnly: true,
    desc: 'Pricing lookup from the Pricing KB category (admin-curated price data).',
  },
  {
    id: 'submit_price_proposal', name: 'Price Proposal', category: 'Admin',
    adminOnly: true,
    desc: 'Show the reviewed price proposal for a product: the platform applies the supplier discount cascade and the customer discount to the list price found in the Pricing KB.',
  },
  {
    id: 'set_product_price', name: 'Set Product Price', category: 'Admin',
    adminOnly: true,
    desc: 'Save the purchase cost and retail price of a product, for all sizes or one, after you approve.',
  },
  {
    id: 'factory_pricing', name: 'Factory Pricing', category: 'Admin',
    adminOnly: true,
    desc: 'See or set the discount we buy at from a factory, how its retail price is set, and fill its product prices from the price list.',
  },
  {
    id: 'customer_discounts', name: 'Customer Discounts', category: 'Admin',
    adminOnly: true,
    desc: 'See or set the discount a customer gets per factory or category, with a warning when it goes below our cost.',
  },
  {
    id: 'seo_dataforseo_call', name: 'DataForSEO Escape Hatch', category: 'Admin',
    adminOnly: true,
    desc: 'Call any DataForSEO endpoint by name when no specific tool fits. Advanced.',
  },

  // ── Presentation Catalogs (admin/owner only) ──────────────────────
  // Multi-step workflow — pick all 8 with the "Select entire workflow"
  // preset in the picker, or fire the comprehensive starter prompt on
  // step 1 to drive the whole flow from a single message.
  {
    id: 'create_catalog', name: 'Create Catalog', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 1,
    desc: 'Step 1 of 8 — initialize a draft catalog and get a catalog_id. Then run the rest of the Catalogs workflow (Attach → Extract → Add → Find Image → Generate → Publish → Send).',
    examples: [
      'Build me a complete catalog called "Spring 2026 — Porcelain Range" from these source PDFs: <pdf_id_1>, <pdf_id_2>. Pull all white porcelain tiles, generate the PDF, then publish.',
      'Start a new catalog "Spring 2026 — Porcelain Range" for Vasilis Imports.',
    ],
  },
  {
    id: 'attach_catalog_pdfs', name: 'Attach Source PDFs', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 2,
    desc: 'Step 2 of 8 — link manufacturer PDFs (uploaded at /catalogs/sources) to the catalog. Required before Extract or Translate.',
    examples: [
      'Attach these source PDFs to my catalog: <pdf_id_1>, <pdf_id_2>',
    ],
  },
  {
    id: 'extract_from_catalog_pdfs', name: 'Extract from PDFs', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 3,
    desc: 'Step 3 of 8 — free-form Vision query over attached PDFs. Returns candidates with bbox-cropped images that you approve inline in chat.',
    examples: [
      'From the attached PDFs, pull all white porcelain tiles with rectified edges',
      'Find all 12mm-thick wood floor options from the catalogs I attached',
    ],
  },
  {
    id: 'translate_pdf_to_catalog', name: 'Translate PDF', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 4,
    desc: 'Step 4 of 8 (alternative to Extract) — whole-PDF → catalog body in one Vision pass. Use when you want the full manufacturer catalog mirrored.',
    examples: [
      'Translate this manufacturer PDF into a new catalog and group materials by category',
      'Mirror this catalog page-by-page into a new draft',
    ],
  },
  {
    id: 'add_material_to_catalog', name: 'Add Material', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 5,
    desc: 'Step 5 of 8 — add one material manually with price from catalog_product / price_monitoring / market_check / manual. Use for materials NOT in the source PDFs.',
    examples: [
      'Add Crema Marfil 600x600 at €24.50 to the "Porcelain Tiles" section',
      'Add product <product_id> to the "Wood" section, pulling price from price monitoring',
    ],
  },
  {
    id: 'find_image_for_material', name: 'Find Image', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 6,
    desc: 'Step 6 of 8 — search platform DB first, then web, for candidate images for a material. Run after Add Material when needs_image:true.',
    examples: [
      'Find candidate images for "Travertine Classic 600x1200"',
    ],
  },
  {
    id: 'adjust_catalog_pricing', name: 'Adjust Pricing', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog',
    desc: 'Optional (run any time before Generate) — re-price the whole catalog/proforma without inventing numbers: set the total ("€2,438"), add/subtract across the doc ("+€400"), a percent ("+15%"), or a flat amount on every line ("+€25 per item"). Discount % + VAT are preserved and the rounding lands the total exactly. Only touches this catalog, never the source.',
    examples: [
      'Re-price catalog <catalog_id> so the payable total is €2,438',
      'Add €400 to catalog <catalog_id>',
      'Increase every price in catalog <catalog_id> by 15%',
      'Add €25 per item to catalog <catalog_id>',
    ],
  },
  {
    id: 'generate_catalog_pdf', name: 'Generate PDF', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 7,
    desc: 'Step 7 of 8 — render the catalog body as A4 PDF (cover + body + back cover) using its template. Returns a 7-day signed URL.',
    examples: [
      'Generate the PDF for catalog <catalog_id>',
    ],
  },
  {
    id: 'publish_catalog', name: 'Publish Catalog', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 8,
    desc: 'Step 8 of 8 — mint a public slug and flip status to published. Returns app.materialshub.gr/c/<slug> for email-gated visitor access. Once published, use the "Send to Customers" button on /catalogs/:id to email it via CRM categories.',
    examples: [
      'Publish catalog <catalog_id> with slug "spring-2026-porcelain"',
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────
// Interior Designer — material search + 3D + lighting + VR + sheets +
// SEO research card (helps designers research aesthetics)
// ─────────────────────────────────────────────────────────────────────

const INTERIOR_DESIGNER_TOOLS: AgentToolEntry[] = [
  {
    id: 'material_search', name: 'Material Search', category: 'Search',
    desc: 'Find materials matching the design request.',
    examples: [
      'Find me 5 rugs for a Mediterranean living room',
    ],
  },
  {
    id: 'analyze_inspiration_url', name: 'Inspiration URL', category: 'Search',
    credits: 1,
    desc: 'Pull design tokens from any webpage and match against the catalog.',
    examples: [
      'Analyze https://www.pinterest.com/pin/12345',
    ],
  },
  {
    id: 'generate_3d', name: '3D Generation', category: 'Generation',
    desc: 'Generate a 3D render via Replicate or Gemini. Async — returns a job ID.',
    examples: [
      'Render a modern Athens loft kitchen with travertine floors',
    ],
  },
  {
    id: 'apply_lighting_preset', name: 'Lighting Preset', category: 'Generation',
    imageRequired: true,
    desc: 'Re-render an existing room image under a different lighting preset (Natural Daylight / Golden Hour / Showroom Spots / etc.).',
    examples: [
      'Re-render this room under "Golden Hour" lighting',
    ],
  },
  {
    id: 'generate_video', name: 'Interior Video', category: 'Generation',
    imageRequired: true, credits: 20,
    desc: 'Animate a room image into a video — walkthrough, product spotlight, before/after, floorplan flythrough or a 9:16 social reel. 12–40 credits depending on model.',
    examples: [
      'Make a walkthrough video from this render',
      'Turn this into a 9:16 social reel',
    ],
  },
  {
    id: 'generate_gemini', name: 'Design / Edit Image', category: 'Generation',
    desc: 'Generate or edit an interior image — redesign, targeted edit, copy a style, render a floor plan, product shot, or a seamless material texture.',
    examples: [
      'Change the floor to warm oak and make the walls warmer',
      'Redesign this room in a japandi style',
    ],
  },
  {
    id: 'virtual_staging', name: 'Virtual Staging', category: 'Generation',
    imageRequired: true,
    desc: 'Furnish an empty room photo with AI-generated furniture in a chosen style.',
    examples: [
      'Stage this empty living room in a Scandinavian style',
    ],
  },
  {
    id: 'manage_client_view', name: 'Client Package', category: 'Generation',
    desc: 'Put a project\'s drawings, sheets, quote and walkthrough on one client view, by id.',
    examples: [
      'Add the kitchen drawings and the accepted quote to the client view of the Papadopoulos project',
    ],
  },
  {
    id: 'save_to_moodboard', name: 'Save to Moodboard', category: 'Generation',
    desc: 'Save a render, staged room or video from this conversation to a moodboard.',
    examples: [
      'Save the last render to my "Kifisia Loft" moodboard',
    ],
  },
  {
    id: 'generate_presentation_sheet', name: 'Presentation Sheet', category: 'Generation',
    desc: 'Build A3 moodboard sheets (material board / color palette / concept board / lighting plan / annotated render / etc.).',
    examples: [
      'Generate a concept board for moodboard "Modern Athens Loft"',
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────
// Demo — admin showcase
// ─────────────────────────────────────────────────────────────────────

const DEMO_TOOLS: AgentToolEntry[] = [];

// ─────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────

export const AGENTS: AgentDescriptor[] = [
  {
    id: 'kai',
    name: 'KAI Agent',
    description: 'Material intelligence — search, sub-agents, B2B, SEO, mentions, presentation sheets, pricing. The default agent for most queries.',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: KAI_TOOLS,
  },
  {
    id: 'interior-designer',
    name: 'Interior Designer',
    description: 'AI-powered interior design with spatial analysis and material matching. 3D + lighting + VR generation.',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: INTERIOR_DESIGNER_TOOLS,
  },
  {
    id: 'demo',
    name: 'Demo Agent',
    description: 'Platform showcase — admin only.',
    allowedRoles: ['admin', 'owner'],
    tools: DEMO_TOOLS,
  },
];

/** Get the agent the user can invoke given their role. Filters tool list by RBAC. */
export function getAccessibleAgents(role: 'viewer' | 'member' | 'admin' | 'owner'): AgentDescriptor[] {
  const isAdmin = role === 'admin' || role === 'owner';
  return AGENTS
    .filter((a) => a.allowedRoles.includes(role))
    .map((a) => ({
      ...a,
      tools: a.tools.filter((t) => isAdmin || !t.adminOnly),
    }));
}

/** Find a tool by id across all agents. */
export function findTool(toolId: string): AgentToolEntry | undefined {
  for (const a of AGENTS) {
    const t = a.tools.find((x) => x.id === toolId);
    if (t) return t;
  }
  return undefined;
}

// TOOLKITS
// Tools are grouped into named "toolkits" so the user can enable / disable a
// whole capability cluster at once instead of ticking 50 checkboxes.

/**
 * One field in a quick-start's collect-then-send form. Rendered generically by
 * ToolkitFormModal. The `key` is referenced from `promptTemplate` as `{{key}}`.
 */
export type ToolkitFormFieldKind = 'text' | 'textarea' | 'number' | 'select' | 'country' | 'country_code' | 'tags' | 'image' | 'clip' | 'website';

export interface ToolkitFormFieldOption {
  value: string;
  label: string;
}

export interface ToolkitFormField {
  /** Template key — referenced as `{{key}}` in `promptTemplate`. */
  key: string;
  /** Label shown above the input. */
  label: string;
  kind: ToolkitFormFieldKind;
  placeholder?: string;
  /** Help text under the field. */
  help?: string;
  /** Required fields block submit until filled. */
  required?: boolean;
  /** Default value (string for all kinds; comma-joined for `tags`). */
  default?: string;
  /** Options for kind='select'. */
  options?: ToolkitFormFieldOption[];
}

/**
 * Deterministic-run descriptor. When a quick-start carries `run`, submitting its
 * form does NOT inject a prompt for the LLM to interpret — instead the collected
 * field values are mapped to the target tool's structured arguments and the tool
 * is invoked directly (mode:'direct_tool' on agent-chat), bypassing the model.
 * RBAC + toolkit gating still apply server-side (the owning toolkit is sent in
 * selected_toolkits; admin-only tools never bind for non-admins).
 */
export interface ToolkitQuickStartRun {
  /** Target agent tool id (must match a registered tool name). */
  tool: string;
  /**
   * Map form-field `key` → tool argument name. Fields not listed map to a tool
   * arg of the same name (identity). Fields that map to nothing are dropped.
   */
  argMap?: Record<string, string>;
  /** Static args merged into every run (e.g. a fixed `action: 'start'`). */
  fixedArgs?: Record<string, unknown>;
  /**
   * Per-tool-arg value coercion (keyed by the RESOLVED tool-arg name):
   *  - 'number'  → Number(value)
   *  - 'boolean' → 'true'/'false' → true/false
   *  - 'csv'     → split on commas → string[]
   *  - 'lines'   → split on newlines/commas → string[]
   * Text fields without a coercion pass through as trimmed strings.
   */
  coerce?: Record<string, 'number' | 'boolean' | 'csv' | 'lines'>;
}

/**
 * Image-generation handoff descriptor for a toolkit quick-start (interior flows).
 */
export interface ToolkitQuickStartGeneration {
  /**
   * Form `image`-field keys whose captured photos become the sent message's
   * attached images, in order (e.g. ['photo'] or ['inspiration','room']).
   */
  imageKeys: string[];
  /**
   * Generation pipeline to force as `selectedGenerationMode` on the send:
   * 'image-edit' | 'redesign' | 'copy-style' | 'floor-plan-render'. Omit to let
   * the interior agent route from the rendered prompt (used by re-light → the
   * lighting tool).
   */
  mode?: string;
  /**
   * Instead of auto-sending, seed the captured photo into a guided builder and
   * open it (the staging wizard collects style/furniture; the gemini-edit canvas
   * collects edit categories). The photo is attached first either way.
   */
  opensModal?: 'virtual-staging' | 'gemini-edit';
}

export interface ToolkitQuickStart {
  /**
   * Short button label, 1–4 words. A BUTTON CAPTION, read next to its toolkit —
   * it is never what the chat says. "This week" is a fine caption on the
   * Appointments card and a meaningless chat bubble on its own; `prompt` below
   * is what the conversation shows in both the LLM and the direct-run path.
   */
  label: string;
  /** One-line explanation shown under the label. */
  description: string;
  /**
   * The sentence this quick-start stands for, written as the user would type it.
   * Injected into the composer + auto-sent for a prompt quick-start; for a `run`
   * quick-start (deterministic, no LLM turn) it is not sent anywhere but still
   * becomes the user's chat bubble — so it must read as a request on its own,
   * never as a fragment that only makes sense under the toolkit heading.
   */
  prompt: string;
  /**
   * What the AGENT says back after a `run` quick-start finishes — first person,
   * past tense, no tool names ("I've pulled up your appointments for the next 7
   * days."). REQUIRED on every `run` quick-start and checked by
   * tests/unit/toolkitCoverage.test.ts.
   */
  done?: string;
  /** Lucide icon name. */
  icon?: string;
  /** Optional workflow_id this quick-start kicks off — used by the WorkflowTracker. */
  workflow_id?: string;
  /**
   * Optional declarative form. When present, clicking the quick-start opens
   * ToolkitFormModal to COLLECT these fields first, then renders
   * `promptTemplate` with the collected values and auto-sends — instead of
   * firing `prompt` and having the agent ask follow-up questions in chat.
   */
  form?: ToolkitFormField[];
  /**
   * Derive the form from the target tool's schema instead of hand-writing it
   * (see toolAutoFields.deriveAutoFields). Enum params become selects carrying
   * EVERY option the z.enum declares, so adding an option to a tool surfaces it
   * in the UI with no frontend edit — which is the point.
   */
  autoFields?: boolean;
  /**
   * Template used with `form`. Placeholders `{{key}}` are substituted with the
   * collected values. Falls back to `prompt` when omitted.
   */
  promptTemplate?: string;
  /**
   * When present, this quick-start runs its target tool deterministically from
   * the collected form values instead of sending a prompt. See ToolkitQuickStartRun.
   */
  run?: ToolkitQuickStartRun;
  /**
   * Image-generation handoff for the interior-design flows. When present, the
   * `form` (which MUST include the `image` field(s) named in `imageKeys`) is the
   * step-by-step capture surface; on submit the captured photo(s) become the
   * message's attached images, the generation pipeline is forced via `mode`, the
   * `promptTemplate` is rendered from the remaining text fields, and ONE complete
   * generation message is auto-sent.
   */
  generation?: ToolkitQuickStartGeneration;
  /**
   * When set, clicking this quick-start opens an interactive design modal in
   * AgentHub (a guided canvas) instead of just sending a prompt.
   */
  opensModal?: 'new-design' | 'virtual-staging' | 'gemini-edit';
  /**
   * When set, clicking this quick-start opens the guided SheetWizardModal with
   * this sheet type pre-selected (the moodboard is chosen inside the wizard).
   * Replaces the old "seed a chat prompt and let the agent ask" flow for
   * presentation sheets. Value is a sheet_type slug (e.g. 'material_board').
   */
  opensSheetWizard?: string;
  /** Hint that this process needs an attached image to do its best work. */
  imageRequired?: boolean;
  /** The form's submit caption, when "Generate" / "Run" would misdescribe it. */
  submitLabel?: string;
}

export interface ToolkitDefinition {
  id: string;
  name: string;
  description: string;
  /** Lucide icon name. */
  icon: string;
  tool_ids: string[];
  /** Visible only to admin/owner. */
  adminOnly?: boolean;
  /** Hidden when the module slug is disabled in public.modules. */
  moduleSlug?: string;
  /** The caller's workspace role must hold one of these; agent-chat drops the cluster's tools otherwise. */
  capability?: Capability | readonly Capability[];
  /** When true, this toolkit is always loaded (cannot be disabled by the user). */
  alwaysOn?: boolean;
  /** Which agents' launchers OFFER this toolkit's quick-starts. `alwaysOn` only. */
  starterAgents?: string[];
  /**
   * 1–4 starter actions surfaced in the ToolkitOnboardingCard the moment the
   * toolkit is enabled (or in the empty state when the chat has no messages
   * yet). Each click pre-fills the chat with `prompt` so the agent has a
   * concrete next step. Without these the user enables the toolkit and is
   * left staring at a blank chat wondering what to ask.
   */
  quick_starts?: ToolkitQuickStart[];
}

const APPROX_TOKENS_PER_TOOL = 250;

export const TOOLKITS: ToolkitDefinition[] = [
  {
    id: 'platform-api',
    name: 'Platform API',
    description:
      'The rest of the platform. When no dedicated tool covers what you asked for, the assistant '
      + 'looks for one of the platform\'s own API endpoints and calls it as you — so a capability '
      + 'nobody wrapped in a tool yet is still reachable. It also reads the figures the platform '
      + 'already works out, so a number it can compute is never a number it cannot tell you.',
    icon: 'Plug',
    alwaysOn: true,
    tool_ids: ['discover_platform_api', 'call_platform_api', 'discover_platform_data', 'call_platform_rpc'],
    quick_starts: [
      {
        label: 'What else can you do?', description: 'Search the platform API for a capability', icon: 'Search',
        prompt: 'Search the platform API for something — I will tell you what I am trying to do.',
        done: 'Here is what the platform API can do for that.',
        promptTemplate: 'Is there a platform API endpoint for {{query}}?',
        run: { tool: 'discover_platform_api' },
        autoFields: true,
      },
    ],
  },
  {
    id: 'core',
    name: 'Core',
    description: 'Always-loaded essentials: knowledge base + catalog + visual + inspiration search, plus load_toolkit so the agent can pull more tools on demand.',
    icon: 'Compass',
    alwaysOn: true,
    tool_ids: [
      'find_records', 'my_day', 'business_performance', 'my_agent_lessons',
      'knowledge_base_search', 'read_document_section', 'material_search', 'visual_search', 'analyze_inspiration_url',
    ],
    quick_starts: [
      {
        label: 'My Day', description: 'Meetings, tasks, invoices, quotes and leads', icon: 'CalendarDays',
        prompt: 'What needs me today?',
        done: 'Here is your day.',
        run: { tool: 'my_day' },
      },
      {
        label: 'Business Performance', description: 'Visits, calls, leads, messages and sales, with charts', icon: 'BarChart3',
        prompt: 'How are we doing?',
        done: 'Here is how the last four weeks went.',
        run: { tool: 'business_performance', fixedArgs: { include_sales: true } },
      },
      {
        label: 'Find a record', description: 'Look anything up by name or number', icon: 'Search',
        prompt: 'Find the record called Tsatsos.',
        done: 'Here is what matched.',
        promptTemplate: 'Find the record called {{query}}.',
        run: { tool: 'find_records', argMap: { query: 'query' } },
        autoFields: true,
        form: [
          { key: 'query', label: 'Name, title or number', kind: 'text', required: true, placeholder: 'Tsatsos' },
        ],
      },
      {
        label: 'What have you learned?', description: 'The working rules learned in this workspace', icon: 'BookOpen',
        prompt: 'What have you learned about working with us?',
        done: 'Here is what I have learned in this workspace.',
        run: { tool: 'my_agent_lessons', fixedArgs: { action: 'list' } },
        autoFields: true,
      },
      {
        label: 'Find materials', description: 'Search the catalog by description', icon: 'Search',
        prompt: 'Find me 5 cement-based grey tiles for a modern bathroom',
        done: 'I\'ve searched the catalog — here\'s what matched.',
        promptTemplate: 'Find me {{count}} {{description}}.',
        run: { tool: 'material_search', argMap: { description: 'query', count: 'limit' }, coerce: { limit: 'number' } },
        // autoFields keeps the two hand-written fields (they override `query` and
        // `limit` by argMap) and ADDS the `aspect` select — colour / texture / style /
        // material — which the schema has always had and the UI never showed.
        autoFields: true,
        form: [
          { key: 'description', label: 'What are you looking for?', kind: 'text', required: true, placeholder: 'cement-based grey tiles for a modern bathroom' },
          { key: 'count', label: 'How many results?', kind: 'number', default: '5' },
        ],
      },
      {
        // No `mode`: the photo is attached and the prompt sent as an ordinary turn, which visual_search answers.
        label: 'Identify a Material', description: 'Attach a photo — find what it is and where to buy it', icon: 'ImageIcon',
        imageRequired: true,
        submitLabel: 'Identify',
        prompt: 'Identify the material in this photo and show me where I can buy it.',
        done: 'Here is what I found in your photo.',
        promptTemplate: 'Identify the material in this photo and show me where I can buy it (Focus on: {{focus}}).',
        generation: { imageKeys: ['photo'] },
        form: [
          { key: 'photo', label: 'Photo', kind: 'image', required: true, help: 'A photo of the material itself, or of a room where it is used.' },
          { key: 'focus', label: 'Which Part of the Photo? (optional)', kind: 'text', placeholder: 'e.g. the wall panelling above the kitchen counter' },
        ],
      },
      {
        label: 'Search the KB', description: 'Look up platform docs', icon: 'Compass',
        prompt: 'How does the 7-vector fusion search work?',
        done: 'I\'ve searched the knowledge base for you.',
        promptTemplate: 'Search the knowledge base: {{query}}',
        run: { tool: 'knowledge_base_search' },
        form: [
          { key: 'query', label: 'What do you want to look up?', kind: 'text', required: true, placeholder: 'How does the 7-vector fusion search work?' },
        ],
      },
      {
        // autoFields surfaces the tool's `focus` enum (all / floor / wall /
        // countertop / ceiling / furniture), which existed in the schema from day
        // one and had never been reachable from the UI.
        label: 'Analyze inspiration', description: 'Pull design tokens from any page', icon: 'Link',
        prompt: 'Analyze a design inspiration URL.',
        done: 'I\'ve analysed that page and pulled out its design tokens.',
        run: { tool: 'analyze_inspiration_url' },
        autoFields: true,
        form: [
          { key: 'url', label: 'Inspiration URL', kind: 'text', required: true, placeholder: 'https://www.pinterest.com/pin/12345/' },
        ],
      },
    ],
  },
  {
    // alwaysOn, and deliberately so. "Look it up" is not a specialist capability — it is the
    // thing every other capability turns out to need, the way `knowledge_base_search` is for the
    // workspace's own documents.
    id: 'web-research',
    name: 'Web Research',
    description: 'Search the open web and read any page in full. Use for competitor and brand questions, distributor / "where to buy" lookups, sitemaps and product indexes — anything the workspace database does not already know.',
    icon: 'Globe',
    alwaysOn: true,
    tool_ids: ['web_search', 'web_fetch', 'web_research_validate'],
    quick_starts: [
      {
        label: 'Search the web', description: 'Answer a question from the open web, with sources', icon: 'Search',
        prompt: 'Who distributes Del Conca tiles in Greece?',
        done: 'Here is what I found, with the sources.',
        // The template has to READ as a request: this string lands in the user's own chat bubble,
        // and a bare `{{query}}` renders as whatever fragment they typed with nothing around it.
        promptTemplate: 'Search the web and answer: {{query}}',
        run: { tool: 'web_search', argMap: { query: 'query' } },
        autoFields: true,
        form: [
          { key: 'query', label: 'What do you want to know?', kind: 'text', required: true, placeholder: 'Who distributes Del Conca tiles in Greece?' },
        ],
      },
      {
        label: 'Read a page', description: 'Fetch a URL in full — no summary', icon: 'FileText',
        prompt: 'Fetch this page and show me what it says.',
        done: 'Here is what that page contains.',
        promptTemplate: 'Fetch {{url}} and show me what it says.',
        run: { tool: 'web_fetch' },
        autoFields: true,
        form: [
          { key: 'url', label: 'Page URL', kind: 'text', required: true, placeholder: 'https://www.example.com/brands/' },
        ],
      },
    ],
  },
  {
    // alwaysOn, because that is what these two already were: agent-chat carried a
    // hardcoded CORE_ALWAYS_TOOLS list to re-add them after the toolkit filter,
    // precisely because they belonged to no cluster. Giving them one expresses the
    // same behaviour in the vocabulary the rest of the system uses, and the picker
    // finally shows the two calculators it was silently binding all along.
    id: 'calculators',
    name: 'Calculators',
    description: 'Deterministic home maths — heat-pump sizing, heating running costs, interior design fees, kitchen and renovation pricing off the live price lists, and tile-floor quantities. Free, instant, no upstream API.',
    icon: 'Calculator',
    alwaysOn: true,
    // Bound everywhere, OFFERED only where the maths belongs. Heat-pump sizing, annual
    // running cost and a fitted-kitchen price are dwelling questions: Trinity quotes them,
    // Vision designs the room, Baxter advises on the property. On Edith's opening screen
    // — an SEO agent — they read as the app having no idea what it is for.
    starterAgents: ['erp', 'interior-designer', 'property-advisor'],
    tool_ids: [
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
    ],
    quick_starts: [
      {
        // autoFields, not a hand-written form: between them these two tools declare
        // six enums (insulation, climate zone, emitter, glazing, A/C type) that no
        // UI had ever offered.
        label: 'Size a heat pump',
        description: 'Required kW from area, insulation, climate zone and emitter',
        icon: 'Calculator',
        prompt: 'How big a heat pump do I need for a 120 m² apartment, post-1980 insulation, zone C, with fan coils?',
        done: 'I\'ve sized the heat pump for that dwelling.',
        run: { tool: 'calculate_heat_pump_sizing' },
        autoFields: true,
        form: [
          { key: 'floor_area_m2', label: 'Heated Floor Area (m²)', kind: 'number', required: true, placeholder: '120' },
        ],
      },
      {
        label: 'Compare heating costs',
        description: 'Annual running cost of six heating methods for one dwelling',
        icon: 'Flame',
        prompt: 'Compare heating costs for a 200 m² home at 132 kWh/m²·yr — which is cheapest to run?',
        done: 'I\'ve compared what each heating method would cost you to run.',
        run: { tool: 'calculate_heating_cost_comparison' },
        autoFields: true,
        form: [
          { key: 'floor_area_m2', label: 'Heated Floor Area (m²)', kind: 'number', required: true, placeholder: '200' },
          { key: 'specific_energy_kwh_m2_yr', label: 'Energy Intensity (kWh/m²·yr)', kind: 'number', required: true, placeholder: '132', help: 'From the ΠΕΑ energy certificate. ~40–60 well-insulated, ~70–90 partial, ~90–120 uninsulated.' },
        ],
      },
      {
        label: 'Price an interior design project',
        description: 'Design fee and timeline from area, property type and package',
        icon: 'Calculator',
        prompt: 'What would a full interior design project cost for an 80 m² apartment?',
        done: 'I\'ve estimated the design fee for that project.',
        run: { tool: 'calculate_interior_design_cost' },
        autoFields: true,
        form: [
          { key: 'project_area_m2', label: 'Area (m²)', kind: 'number', required: true, placeholder: '80' },
        ],
      },
      {
        label: 'Work out how many tiles',
        description: 'Tiles and m² to order from a size and an area, with the overage for cuts',
        icon: 'Grid3x3',
        prompt: 'How many 60×120 tiles do I need for 25 m² laid diagonally?',
        done: 'I\'ve worked out the tiles to order.',
        run: { tool: 'calculate_tile_quantity' },
        autoFields: true,
        form: [
          { key: 'area_m2', label: 'Area (m²)', kind: 'number', required: true, placeholder: '25' },
          { key: 'tile_width_cm', label: 'Tile Width (cm)', kind: 'number', required: true, placeholder: '60' },
          { key: 'tile_length_cm', label: 'Tile Length (cm)', kind: 'number', required: true, placeholder: '120' },
        ],
      },
      {
        // Only the run length is asked for. The model/worktop choices are ROWS in the kitchen
        // blueprint, not enum members, so there is nothing here to mirror — the tool returns the
        // live list of finishes with its first answer and the user picks from that.
        label: 'Price a kitchen',
        description: 'Cost of a fitted kitchen from its running metres, off the live price list',
        icon: 'Calculator',
        prompt: 'What would a 6 metre kitchen cost? Show me the finishes and worktops available.',
        done: 'I\'ve priced that kitchen off the live price list.',
        run: { tool: 'calculate_kitchen_cost' },
        autoFields: true,
        form: [
          { key: 'run_length_m', label: 'Base Cabinet Run (m)', kind: 'number', required: true, placeholder: '6', help: 'Add up the walls the kitchen runs along.' },
        ],
      },
      {
        // No form: rooms are a list (or a project's confirmed drawing takeoff), which a form cannot hold.
        label: 'Tile a floor',
        description: 'Boxes of a tile for your rooms or your project’s floor plan, plus adhesive and grout',
        icon: 'Grid3x3',
        prompt: 'How many boxes of a tile do I need for my floor? I can give you the room sizes, or use the rooms marked on my project’s floor plan.',
      },
      {
        label: 'Tile a project’s floor plan',
        description: 'Boxes for the rooms marked on a project’s floor-plan drawing',
        icon: 'Grid3x3',
        prompt: 'Work out the tiles for the rooms on my project’s floor plan.',
        done: 'I’ve worked out the tiles for those rooms.',
        run: { tool: 'plan_tile_installation' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', kind: 'text', required: true },
          { key: 'product_name', label: 'Tile Product', kind: 'text', required: true },
          { key: 'size', label: 'Size (e.g. 60x120)', kind: 'text' },
        ],
      },
      {
        // No form: the project types and their dimensions are rows in the starter blueprints, so
        // the first call lists them and the user answers in chat.
        label: 'Estimate a renovation',
        description: 'Full scope of works, priced off the live renovation price lists',
        icon: 'ListChecks',
        prompt: 'What renovation projects can you price? Show me what each one needs.',
        done: 'Here are the renovation types I can price and what each needs.',
        run: { tool: 'estimate_project_plan' },
      },
    ],
  },
  {
    id: 'catalogs',
    capability: 'pricing.manage',
    name: 'Catalogs',
    description: 'Build email-gated catalog landing pages from manufacturer PDFs. 8-step workflow + optional re-pricing.',
    icon: 'BookOpen',
    adminOnly: true,
    moduleSlug: 'presentation-catalogs',
    tool_ids: [
      'create_catalog', 'attach_catalog_pdfs', 'extract_from_catalog_pdfs',
      'translate_pdf_to_catalog', 'add_material_to_catalog', 'find_image_for_material',
      'adjust_catalog_pricing', 'generate_catalog_pdf', 'publish_catalog',
    ],
    quick_starts: [
      {
        label: 'Build my first catalog',
        description: 'Walk me through the 8-step builder from scratch',
        prompt: 'Build a new catalog, then guide me through attaching source PDFs, extracting sections, generating the PDF, and publishing.',
        icon: 'Plus',
        workflow_id: 'catalog-build',
        promptTemplate: 'Start a new catalog titled "{{title}}" for {{client}}, then walk me through attaching source PDFs, extracting sections, generating the PDF, and publishing.',
        form: [
          { key: 'title', label: 'Catalog Title', kind: 'text', required: true, placeholder: 'Spring 2026 — Porcelain Range' },
          { key: 'client', label: 'Client Name', kind: 'text', required: true, placeholder: 'Vasilis Imports' },
        ],
      },
      {
        label: 'Translate an existing PDF',
        description: 'Mirror a manufacturer PDF as a new catalog in one Vision pass',
        prompt: 'Translate one of my uploaded source PDFs into a brand-new catalog.',
        icon: 'BookOpen',
        workflow_id: 'catalog-translate',
      },
      {
        label: 'Resume a draft',
        description: 'Continue building an in-progress catalog',
        prompt: 'List my draft catalogs and let me pick one to keep building.',
        icon: 'PencilLine',
        workflow_id: 'catalog-resume',
      },
      {
        label: 'Generate PDF (grid or list)',
        description: 'Render the catalog PDF — pick a table list or an image grid',
        icon: 'FileText',
        prompt: 'Generate the PDF for one of my catalogs.',
        promptTemplate: 'Generate the PDF for catalog "{{catalog}}" using the {{layout}} layout{{proforma}}.',
        form: [
          { key: 'catalog', label: 'Which catalog?', kind: 'text', required: true, placeholder: 'Spring 2026 — Porcelain Range' },
          // Values are generate_catalog_pdf's `layout` z.enum. They used to be the
          // prose 'table list' / 'image grid', which the enum rejects outright — the
          // agent had to translate them back on every run.
          { key: 'layout', label: 'Layout', kind: 'select', default: 'list', options: [
            { value: 'list', label: 'Table List (Quote-Style)' },
            { value: 'grid', label: 'Image Grid (Cards)' },
          ] },
          { key: 'proforma', label: 'Totals block?', kind: 'select', default: '', options: [
            { value: '', label: 'No — plain catalog' },
            { value: ', as a proforma with a totals block', label: 'Yes — Proforma with Totals' },
          ] },
        ],
      },
      {
        label: 'Send a published catalog',
        description: 'Email a published catalog to CRM categories',
        prompt: 'Show me my published catalogs so I can pick one to send to selected CRM categories.',
        icon: 'Send',
        workflow_id: 'catalog-send',
      },
      {
        label: 'Adjust pricing',
        description: 'Re-price a catalog / proforma to a target total, +€, or +%',
        icon: 'Percent',
        prompt: 'Re-price one of my catalogs to a target total.',
        promptTemplate: 'Re-price catalog "{{catalog}}" so the {{basis}} total becomes {{target}}. Scale every line proportionally, keep each line\'s discount %, then regenerate the PDF.',
        form: [
          { key: 'catalog', label: 'Which catalog / proforma?', kind: 'text', required: true, placeholder: 'Προσφορά ΠΡΦ-20-01645' },
          // Values are adjust_catalog_pricing's `basis` z.enum, not the parenthetical
          // prose they used to be — the enum accepts only 'payable' | 'net'.
          { key: 'basis', label: 'Which total?', kind: 'select', default: 'payable', options: [
            { value: 'payable', label: 'Payable — VAT Included' },
            { value: 'net', label: 'Net — Before VAT' },
          ] },
          { key: 'target', label: 'Target Total or Change', kind: 'text', required: true, placeholder: '€2,438  ·  +400  ·  +15%  ·  +25 per item' },
        ],
      },
    ],
  },
  {
    id: 'mentions',
    capability: 'marketing.seo',
    name: 'Mention Monitoring',
    description: 'Track product / brand / keyword mentions across news, blogs, RSS, YouTube + LLM probes.',
    icon: 'Megaphone',
    moduleSlug: 'mention-monitoring',
    tool_ids: [
      'track_product_mentions', 'get_mention_summary', 'check_llm_visibility', 'find_negative_mentions',
    ],
    quick_starts: [
      {
        label: 'Track a brand', description: 'Start monitoring a brand across news + blogs + LLM responses', icon: 'Plus',
        prompt: 'Start tracking mentions for a brand.',
        promptTemplate: 'Start tracking mentions for "{{subject}}" across {{sources}}. Configure alerts for spikes and negative sentiment.',
        form: [
          { key: 'subject', label: 'Brand / Product / Keyword to track', kind: 'text', required: true, placeholder: 'Flobali' },
          { key: 'sources', label: 'Sources', kind: 'select', default: 'news, blogs, RSS and LLM responses', options: [
            { value: 'news, blogs, RSS and LLM responses', label: 'News + blogs + RSS + LLM (all)' },
            { value: 'news and blogs', label: 'News + Blogs Only' },
            { value: 'LLM responses', label: 'LLM responses only' },
          ] },
        ],
      },
      {
        label: 'Check LLM visibility', description: 'See where major LLMs cite us', icon: 'Bot',
        prompt: 'Show me the LLM visibility snapshot for a tracked brand.',
        promptTemplate: 'Show me the LLM visibility snapshot for "{{subject}}".',
        form: [
          { key: 'subject', label: 'Which tracked brand / subject?', kind: 'text', required: true, placeholder: 'Flobali' },
        ],
      },
      { label: 'Find negatives', description: 'Surface negative-sentiment mentions for triage', prompt: 'List the most recent negative-sentiment mentions for any of my tracked subjects so I can triage them.', icon: 'AlertCircle' },
    ],
  },
  {
    id: 'price-monitoring',
    capability: ['pricing.manage', 'quotes.use'],
    name: 'Price Monitoring',
    description: 'Track what competitors charge for your products across retailers (Perplexity + DataForSEO + Firecrawl verification).',
    icon: 'Percent',
    moduleSlug: 'price-monitoring',
    tool_ids: ['track_product_prices', 'get_price_summary'],
    quick_starts: [
      { label: 'Track prices', description: 'Start monitoring competitor prices on a product', prompt: 'Start tracking competitor prices for one of my products — help me pick which one.', icon: 'Plus' },
      { label: 'Price Check', description: 'See current competitor prices for a product', prompt: 'Show me what competitors are charging for one of my tracked products.', icon: 'Search' },
    ],
  },
  {
    id: 'contracts',
    capability: ['quotes.use', 'finance.manage'],
    name: 'Contracts',
    description: 'List contracts and send drafts for e-signature (sending asks to Approve first).',
    icon: 'FileText',
    moduleSlug: 'contracts',
    tool_ids: ['manage_contracts'],
    quick_starts: [
      {
        label: 'My Contracts', description: 'List recent contracts', icon: 'ListChecks',
        prompt: 'List my recent contracts and their status.',
        done: 'I\'ve pulled up your contracts and where each one stands.',
        promptTemplate: 'List my {{context}} contracts and their status.',
        run: { tool: 'manage_contracts', fixedArgs: { action: 'list' } },
        form: [
          // manage_contracts.context — the four business areas a contract can belong to.
          { key: 'context', label: 'Area', kind: 'select', options: [
            { value: 'hr', label: 'HR' },
            { value: 'finance', label: 'Finance' },
            { value: 'project', label: 'Project' },
            { value: 'realestate', label: 'Real Estate' },
          ] },
        ],
      },
      // Sending needs a contract_id only a prior list can supply, so it stays a prompt.
      { label: 'Send for signature', description: 'Send a draft contract to sign', prompt: 'Send a draft contract for e-signature — help me pick which one.', icon: 'Send' },
    ],
  },
  {
    id: 'inbox',
    capability: 'inbox.use',
    name: 'Inbox',
    description: 'List customer conversations and reply to one (a customer-facing reply asks to Approve first).',
    icon: 'Inbox',
    moduleSlug: 'inbox',
    tool_ids: ['manage_inbox'],
    quick_starts: [
      {
        label: 'Open conversations', description: 'List recent customer threads', icon: 'ListChecks',
        prompt: 'Show my open customer conversations.',
        done: 'I\'ve pulled up your open customer conversations.',
        run: { tool: 'manage_inbox', fixedArgs: { action: 'list' } },
      },
      // Replying needs a thread_id only the list above can supply.
      { label: 'Reply to a thread', description: 'Draft and send a customer reply', prompt: 'Help me reply to a customer conversation.', icon: 'Send' },
      // A question needs a thread_id too, and the question itself; the model asks for both.
      {
        label: 'Ask a spreadsheet they sent', description: 'Question a price list or order sheet from a conversation', icon: 'ListChecks',
        prompt: 'A customer or supplier sent a spreadsheet in one of my inbox conversations — help me ask it a question (totals, a filter, a ranking).',
      },
    ],
  },
  {
    id: 'mail',
    capability: 'inbox.use',
    name: 'Mail',
    description: 'Work your mail end to end: find an email, read it and its attachments, then act — book the invoice and prepare its payment, build a quote and turn it into an order, add the sender to the CRM, reply or tidy up. Every write asks to Approve first. Gmail and Viber are for the platform operator only.',
    icon: 'Mail',
    moduleSlug: 'inbox',
    tool_ids: ['mail_search', 'mail_read', 'mail_attachment', 'mail_book_bill', 'mail_reply', 'mail_update', 'mail_sender_to_crm', 'mail_rules', 'mail_templates'],
    quick_starts: [
      {
        label: 'Find an email', description: 'Search the Inbox (and Gmail)', icon: 'Search',
        prompt: 'Help me find an email.',
        promptTemplate: 'Find the emails about {{query}} in {{source}}.',
        form: [
          { key: 'query', label: 'Sender, subject or words', kind: 'text', required: true },
          // mail_search.source — Gmail and Viber are refused server-side for anyone but the platform operator.
          { key: 'source', label: 'Mailbox', kind: 'select', default: 'all', options: [
            { value: 'all', label: 'All Mailboxes' },
            { value: 'inbox', label: 'Workspace Inbox' },
            { value: 'gmail', label: 'Gmail (Operator)' },
            { value: 'viber', label: 'Viber (Operator)' },
          ] },
        ],
      },
      { label: 'Book an emailed invoice', description: 'Invoice attachment → supplier bill → payment', icon: 'Receipt', prompt: 'Find the latest invoice emailed to us, book it as a supplier bill and prepare the payment.' },
      { label: 'Email → Order', description: 'Read an order from an email and make the quote and order', icon: 'ShoppingCart', prompt: 'Read the order in the latest customer email and turn it into a quote, then an order.' },
      {
        label: 'Make an Email Rule', description: 'Say what should happen when a certain email arrives', icon: 'Mail',
        prompt: 'Help me make an email rule.',
        promptTemplate: 'Make an email rule: {{words}}',
        form: [{ key: 'words', label: 'What should happen, and to which emails', kind: 'text', required: true }],
      },
      {
        label: 'Save a Template', description: 'A ready-made text for emails and messages', icon: 'FileText',
        prompt: 'Help me write and save a message template.',
        promptTemplate: 'Write a message template called "{{name}}" that says: {{words}}. Show it to me, then save it.',
        form: [
          { key: 'name', label: 'Name', kind: 'text', required: true },
          { key: 'words', label: 'What it should say', kind: 'text', required: true },
        ],
      },
      { label: 'Unread with Files', description: 'What arrived with attachments', icon: 'Inbox', prompt: 'Show my unread emails that have attachments.' },
    ],
  },
  {
    id: 'reviews',
    capability: 'marketing.seo',
    name: 'Reviews',
    description: 'List reviews written about you and post a public reply (a reply asks to Approve first).',
    icon: 'Star',
    moduleSlug: 'reviews',
    tool_ids: ['manage_reviews'],
    quick_starts: [
      {
        label: 'Unanswered Reviews', description: 'Reviews you have not replied to', icon: 'ListChecks',
        prompt: 'Show the reviews about me that I haven\'t replied to yet.',
        done: 'I\'ve pulled up the reviews still waiting on a reply.',
        run: { tool: 'manage_reviews', fixedArgs: { action: 'list', only_unanswered: true } },
      },
      // Replying needs a review_id only the list above can supply.
      { label: 'Reply to a review', description: 'Draft and post a public reply', prompt: 'Help me reply to a review about me.', icon: 'Send' },
    ],
  },
  {
    id: 'google-ads',
    capability: 'marketing.seo',
    name: 'Google Ads',
    description: 'Read and audit your Google Ads account, draft Search campaigns from your own search data, launch them paused, and manage budgets and keywords. Every change asks to Approve first.',
    icon: 'Megaphone',
    moduleSlug: 'google-ads',
    tool_ids: ['google_ads_account', 'google_ads_report', 'google_ads_audit', 'google_ads_draft_campaign', 'manage_google_ads'],
    quick_starts: [
      {
        label: 'Account Status', description: 'Which account is connected and its budget ceiling', icon: 'BadgeCheck',
        prompt: 'Is my Google Ads account connected?',
        done: 'Here is your Google Ads connection.',
        run: { tool: 'google_ads_account', fixedArgs: { action: 'status' } },
      },
      {
        label: 'Campaign Performance', description: 'Cost, clicks and conversions by campaign', icon: 'BarChart3',
        prompt: 'Show how my Google Ads campaigns performed over the last 30 days.',
        done: 'Here are your campaigns for the last 30 days.',
        run: { tool: 'google_ads_report', fixedArgs: { kind: 'campaigns', days: 30 } },
      },
      {
        label: 'Audit My Account', description: 'Tracking, wasted spend, budgets and ad quality', icon: 'ShieldCheck',
        prompt: 'Audit my Google Ads account.',
        done: 'Here is the audit of your Google Ads account.',
        run: { tool: 'google_ads_audit', fixedArgs: { days: 30 } },
      },
      {
        label: 'Draft a campaign', description: 'A Search campaign built from your own pages and search data', icon: 'Pencil',
        prompt: 'Draft a Google Ads search campaign for me.',
        promptTemplate: 'Draft a Google Ads Search campaign for: {{goal}}. Daily budget {{budget}}. Check the connection first, use my site\'s own search queries and landing pages for the keywords and URLs, save it as a draft and show me every problem. Do not launch it.',
        form: [
          { key: 'goal', label: 'What Should It Sell?', kind: 'text', required: true, placeholder: 'Large-format porcelain tiles, Athens' },
          { key: 'budget', label: 'Daily Budget', kind: 'text', required: true, placeholder: '20' },
        ],
      },
    ],
  },
  {
    id: 'creative-studio',
    capability: 'marketing.seo',
    name: 'Creative Studio',
    description: 'One brief becomes a campaign plan of captions, images, branded creatives and videos in your brand look. You see the credit estimate and approve it before anything is generated; every result is a draft post.',
    icon: 'Sparkles',
    moduleSlug: 'creative-studio',
    tool_ids: ['manage_creative'],
    quick_starts: [
      {
        label: 'Plan a campaign', description: 'Captions, images and video from one brief', icon: 'Sparkles',
        prompt: 'Plan a marketing campaign for me.',
        promptTemplate: 'Plan a campaign: {{goal}}. Channels: {{channels}}. Price or offer to show: {{price}}. Video: {{video}}. Check my brand first, put my brand on every image as a branded creative, propose the plan with its credit estimate, and wait for my approval before generating anything.',
        form: [
          { key: 'goal', label: 'What Should It Promote?', kind: 'text', required: true, placeholder: 'Our new large-format porcelain series' },
          { key: 'channels', label: 'Channels', kind: 'text', required: true, placeholder: 'Instagram and Facebook' },
          { key: 'price', label: 'Price or Offer', kind: 'text', required: false, placeholder: 'From €24.90/m², until 31 December' },
          { key: 'video', label: 'Include Video?', kind: 'text', required: false, placeholder: 'One short reel' },
        ],
      },
      {
        label: 'Video Ideas', description: 'Which videos a product, project or listing can make now', icon: 'Lightbulb',
        prompt: 'Which videos can we make?',
        promptTemplate: 'Which videos can we make about: {{subject}}? Find it in our products, projects or listings, run video_ideas on it, recommend the best two or three with the reason, and tell me what the others still need. Make nothing yet.',
        form: [
          { key: 'subject', label: 'Product, Project or Listing', kind: 'text', required: true, placeholder: 'Its name or code' },
        ],
      },
      {
        label: 'Make a product video', description: 'A finished video from your own photos', icon: 'Video',
        prompt: 'Make a short product video.',
        promptTemplate: 'Make a short {{channel}} video about our product: {{subject}}. Price to show: {{price}}. Voice-over: {{voice}}. Find the product, run video_ideas on it, pick the template that suits it best, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'subject', label: 'Product', kind: 'text', required: true, placeholder: 'Its name or code' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
          { key: 'price', label: 'Price', kind: 'text', required: false, placeholder: 'From €24.90/m²' },
          { key: 'voice', label: 'Voice-Over', kind: 'text', required: false, placeholder: 'Yes, in Greek, a warm voice' },
        ],
      },
      {
        label: 'Make an offer or news video', description: 'A sale, last pieces, an opening or an event', icon: 'Megaphone',
        prompt: 'Make a short offer or announcement video.',
        promptTemplate: 'Make a short {{channel}} video that announces: {{news}}. Until or on: {{date}}. Read the offer video templates (video_templates, category offer), pick the best fit, use only what I told you, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'news', label: 'Offer or News', kind: 'text', required: true, placeholder: 'Last 14 m² of a floor tile, or a new showroom' },
          { key: 'date', label: 'Date', kind: 'text', required: false, placeholder: '31 January' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Answer a question in a video', description: 'One tip or customer question, explained', icon: 'MessageCircleQuestion',
        prompt: 'Make a short video that answers a customer question.',
        promptTemplate: 'Make a short {{channel}} video that answers: {{question}}. Check the answer in our knowledge base or product data first and tell me the source. Read the tip video templates (video_templates, category teach), pick the best fit, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'question', label: 'Question or Tip', kind: 'text', required: true, placeholder: 'Can this tile go outside?' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Make a company video', description: 'Holidays, new year, anniversary, team, story, address or delivery', icon: 'Building2',
        prompt: 'Make a short video about our company.',
        promptTemplate: 'Make a short {{channel}} video for our company: {{what}}. Read the company video templates (video_templates, category company), pick the best fit, ask me for the names, years, address or photos it needs, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'what', label: 'What Is It For?', kind: 'text', required: true, placeholder: 'New year wishes, or how to find our showroom' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Add captions to my clip', description: 'What you say, written on the clip you filmed', icon: 'Captions',
        prompt: 'Put captions on a clip I filmed.',
        promptTemplate: 'Make a {{channel}} video from the clip I filmed: {{clip}}. Use the clip-captions video template with that clip, open with this headline: {{headline}}, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'clip', label: 'Your Clip', kind: 'clip', required: true, help: 'MP4 or MOV, 6 to 30 seconds, up to 100 MB.' },
          { key: 'headline', label: 'Headline', kind: 'text', required: true, placeholder: 'How we lay large tiles' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Make a review video', description: 'A real customer review on your photo', icon: 'Star',
        prompt: 'Make a video from one of our real customer reviews. Read them with the reviews action, show me the best three word for word, and let me choose before you propose the plan.',
      },
      {
        label: 'Waiting for a Video', description: 'New products and finished projects without one', icon: 'ListVideo',
        prompt: 'What has no video yet?',
        done: 'These have no video yet.',
        run: { tool: 'manage_creative', fixedArgs: { action: 'video_suggestions' } },
      },
      {
        label: 'Video Templates', description: 'Ready-made designs and your saved ones', icon: 'LayoutTemplate',
        prompt: 'Show the video templates.',
        done: 'Here are the video templates.',
        run: { tool: 'manage_creative', fixedArgs: { action: 'video_templates' } },
      },
      {
        label: 'My Campaign Plans', description: 'Recent plans, their status and credits', icon: 'ListChecks',
        prompt: 'Show my campaign plans.',
        done: 'Here are your campaign plans.',
        run: { tool: 'manage_creative', fixedArgs: { action: 'list_plans' } },
      },
      {
        label: 'My Brand', description: 'Logo, colours and what is missing', icon: 'Palette',
        prompt: 'Show my brand.',
        done: 'Here is your brand.',
        run: { tool: 'manage_creative', fixedArgs: { action: 'brand_kit' } },
      },
    ],
  },
  {
    id: 'showroom-scenes',
    capability: 'moodboards.use',
    name: 'Showroom Scenes',
    description: 'One photo shown with many product finishes. List scenes and publish or unpublish them.',
    icon: 'ImageIcon',
    moduleSlug: 'showroom-scenes',
    tool_ids: ['manage_showroom_scenes'],
    quick_starts: [
      {
        label: 'My Scenes', description: 'Scenes and Public Links', icon: 'Sparkles',
        prompt: 'Which showroom scenes do I have?',
        done: 'I\'ve pulled up your showroom scenes.',
        run: { tool: 'manage_showroom_scenes', fixedArgs: { action: 'list' } },
      },
    ],
  },
  {
    id: 'appointments',
    capability: 'crm.view',
    name: 'Appointments',
    description: 'List upcoming appointments and schedule new ones with reminders to yourself.',
    icon: 'CalendarClock',
    moduleSlug: 'crm',
    tool_ids: ['manage_appointments'],
    quick_starts: [
      {
        label: 'This week', description: 'Upcoming Appointments', icon: 'CalendarDays',
        prompt: 'What appointments do I have coming up this week?',
        done: 'I\'ve pulled up your appointments for the next 7 days.',
        run: { tool: 'manage_appointments', fixedArgs: { action: 'list', days: 7 } },
      },
      {
        label: 'Schedule one', description: 'Book a new appointment', icon: 'CalendarPlus',
        prompt: 'Schedule an appointment for me — I\'ll give you the details.',
        done: 'I\'ve booked that appointment for you.',
        promptTemplate: 'Schedule "{{subject}}" with {{party_name}} at {{meeting_at}}.',
        run: { tool: 'manage_appointments', fixedArgs: { action: 'schedule' } },
        form: [
          { key: 'subject', label: 'Subject', kind: 'text', required: true, placeholder: 'Site visit — Kolonaki apartment' },
          { key: 'meeting_at', label: 'When', kind: 'text', required: true, placeholder: '2026-08-14 10:00' },
          { key: 'party_name', label: 'With', kind: 'text', placeholder: 'Maria Papadopoulou' },
          { key: 'location', label: 'Location', kind: 'text', placeholder: 'Office / address / video link' },
          { key: 'notes', label: 'Notes', kind: 'textarea' },
        ],
      },
    ],
  },
  {
    id: 'real-estate',
    capability: 'realestate.view',
    name: 'Real Estate',
    description: 'Manage property listings, valuations, viewings and leads.',
    icon: 'Building2',
    moduleSlug: 'real-estate',
    tool_ids: ['manage_real_estate'],
    quick_starts: [
      {
        label: 'My Listings', description: 'List active properties', icon: 'ListChecks',
        prompt: 'Show my real-estate listings.',
        done: 'I\'ve pulled up your property listings.',
        run: { tool: 'manage_real_estate', fixedArgs: { action: 'list_properties' } },
      },
      {
        label: 'New listing', description: 'Create a property listing', icon: 'Plus',
        prompt: 'Create a new property listing — I\'ll give you the details.',
        done: 'I\'ve created that property listing.',
        promptTemplate: 'Create a property listing "{{title}}" in {{town}} at {{price}}.',
        run: { tool: 'manage_real_estate', fixedArgs: { action: 'create_listing' }, coerce: { price: 'number', area: 'number' } },
        form: [
          { key: 'title', label: 'Title', kind: 'text', required: true, placeholder: '3-bed maisonette with sea view' },
          { key: 'town', label: 'Town / Area', kind: 'text', required: true, placeholder: 'Voula' },
          { key: 'price', label: 'Price (€)', kind: 'number', required: true, placeholder: '450000' },
          { key: 'area', label: 'Area (m²)', kind: 'number', placeholder: '120' },
          // property_type / transaction_type are free strings in the schema, not enums —
          // a select here would invent options the tool never declared.
          { key: 'property_type', label: 'Property Type', kind: 'text', placeholder: 'apartment / maisonette / plot' },
          { key: 'transaction_type', label: 'Transaction', kind: 'text', placeholder: 'sale / rent' },
        ],
      },
      {
        label: 'Find leads', description: 'Buyers matching your listings', icon: 'Users',
        prompt: 'Find buyer leads for my listings.',
        done: 'I\'ve matched buyer leads against your listings.',
        run: { tool: 'manage_real_estate', fixedArgs: { action: 'find_leads' } },
      },
    ],
  },
  {
    id: 'sourcing',
    capability: ['pricing.manage', 'quotes.use'],
    name: 'Sourcing',
    description: 'Find a supplier for a product and draft / send a purchase order.',
    icon: 'ShoppingCart',
    tool_ids: ['source_product', 'create_purchase_order', 'send_purchase_order'],
    quick_starts: [
      { label: 'Source a product', description: 'Find a supplier', prompt: 'Help me source a product from a supplier.', icon: 'Search' },
      {
        label: 'Sourcing Board', description: 'Open demand and how it is supplied', icon: 'ListChecks',
        prompt: 'Show me the sourcing board.',
        done: 'Here is the sourcing board.',
        run: { tool: 'source_product', fixedArgs: { action: 'board' } },
      },
    ],
  },
  {
    id: 'trip-expenses',
    moduleSlug: 'sales-finance',
    name: 'Trip Expenses',
    description: 'Create trip/expense cards, add lines and submit them for approval.',
    icon: 'ReceiptText',
    tool_ids: ['create_trip_card', 'add_trip_expense', 'list_trip_cards', 'submit_trip_card'],
    quick_starts: [
      { label: 'My Trip Cards', description: 'List expense cards', prompt: 'Show my trip expense cards.', icon: 'ListChecks' },
      { label: 'New trip card', description: 'Start a trip expense card', prompt: 'Start a new trip expense card for me.', icon: 'Plus' },
    ],
  },
  {
    id: 'travel',
    capability: 'workspace.read',
    moduleSlug: 'travel',
    name: 'Travel',
    description: 'Find flight fares, cost one onto your trip card for finance to approve, see your trips and record what you booked. Never books with an airline.',
    icon: 'Plane',
    tool_ids: ['search_flights', 'add_flight_to_trip_card', 'list_my_trips', 'record_trip_booking'],
    quick_starts: [
      {
        label: 'My Trips', description: 'Upcoming trips and bookings', icon: 'CalendarDays',
        prompt: 'Show my upcoming trips.',
        done: 'Here are your trips.',
        run: { tool: 'list_my_trips' },
        autoFields: true,
      },
      {
        label: 'Find a flight', description: 'Fares for a route and dates', icon: 'Plane',
        prompt: 'Find me a flight.',
        done: 'The search ran. Nothing is booked.',
        promptTemplate: 'Find flights from {{origin}} to {{destination}} on {{departure}}.',
        run: { tool: 'search_flights' },
        autoFields: true,
      },
    ],
  },
  {
    id: 'expenses',
    capability: 'finance.manage',
    name: 'Expenses',
    description: 'Record a business operating expense as a categorized supplier bill.',
    icon: 'ReceiptText',
    // `finance` is not a row in `public.modules` — the slug is `sales-finance` everywhere else in
    // the repo (#395). `enabledModules.includes('finance')` is therefore false in every workspace,
    // so `getAccessibleToolkits` hid this toolkit from EVERYONE, permanently, including the
    // operator root. None of its four tools has an `AgentToolEntry` either, so the command palette
    // did not list them individually — Expenses was unreachable from both browse surfaces.
    moduleSlug: 'sales-finance',
    tool_ids: ['record_expense', 'list_recent_expenses', 'pay_expense', 'get_expense_payments', 'list_mydata_expenses', 'pay_bill_via_revolut', 'attach_expense_document'],
    quick_starts: [
      {
        label: 'Recent Expenses', description: 'What we have booked', icon: 'ListChecks',
        prompt: 'Show my recent expenses.',
        done: 'Here are the expenses we have booked.',
        run: { tool: 'list_recent_expenses' },
        // `autoFields` derives the Source select from the tool's own z.enum, so "only the ones
        // from myDATA" is a control rather than a sentence the model has to interpret — and the
        // options cannot drift from what the tool accepts.
        autoFields: true,
      },
      {
        label: 'From myDATA', description: 'What suppliers filed against us', icon: 'Inbox',
        prompt: 'Show the expense documents our suppliers have filed against us on myDATA.',
        done: 'Here is what suppliers have filed against us on myDATA.',
        run: { tool: 'list_mydata_expenses', fixedArgs: { action: 'documents' } },
        // The one filter that changes the answer rather than narrowing it: everything ΑΑΔΕ ever
        // sent, versus what nobody has booked yet.
        form: [
          { key: 'booked', label: 'Show', kind: 'select', options: [
            { value: 'all', label: 'Everything from myDATA' },
            { value: 'only_unbooked', label: 'Not booked yet' },
            { value: 'only_booked', label: 'Already Booked' },
          ] },
        ],
      },
      {
        label: 'Suppliers on myDATA', description: 'Who files against us, and how much', icon: 'Building2',
        prompt: 'Which suppliers have filed documents against us on myDATA, and how much is still unfiled?',
        done: 'Here are the suppliers filing against us on myDATA.',
        run: { tool: 'list_mydata_expenses', fixedArgs: { action: 'suppliers' } },
      },
      { label: 'Attach a document', description: 'Link it to orders and payments', prompt: 'Show me what a received supplier document is attached to, and what it could be attached to. Ask me which document.', icon: 'Inbox' },
      { label: 'Pay an expense', description: 'Settle a supplier bill', prompt: 'I want to pay an expense — show me what is unpaid.', icon: 'Banknote' },
      { label: 'Record an expense', description: 'Log a business cost', prompt: 'Record a business expense — I\'ll give you the details.', icon: 'Plus' },
    ],
  },
  {
    id: 'company-assets',
    capability: 'workspace.read',
    name: 'Company Assets',
    description: 'Track company vehicles, phones, cards, laptops & equipment and who holds each (shared with Finance + HR).',
    icon: 'Package',
    tool_ids: ['manage_company_assets'],
    quick_starts: [
      {
        label: 'List assets', description: 'Company assets & holders', icon: 'ListChecks',
        prompt: 'List our company assets and who holds each one.',
        done: 'I\'ve pulled up the company assets and who holds each one.',
        promptTemplate: 'List our {{category}} assets and who holds each one.',
        run: { tool: 'manage_company_assets', fixedArgs: { action: 'list' } },
        // autoFields would derive every `add`-only field too; the category filter is
        // the only one `list` reads, so it is the only one asked for.
        form: [
          { key: 'category', label: 'Category', kind: 'select', options: [
            { value: 'vehicle', label: 'Vehicle' },
            { value: 'phone', label: 'Phone' },
            { value: 'laptop', label: 'Laptop' },
            { value: 'payment_card', label: 'Payment Card' },
            { value: 'equipment', label: 'Equipment' },
            { value: 'other', label: 'Other' },
          ] },
        ],
      },
      {
        label: 'Add an asset', description: 'Register a company asset', icon: 'Plus',
        prompt: 'Add a company asset — I\'ll give you the details.',
        done: 'I\'ve registered that asset.',
        promptTemplate: 'Register a {{category}} asset "{{name}}".',
        run: { tool: 'manage_company_assets', fixedArgs: { action: 'add' }, coerce: { cost: 'number' } },
        form: [
          { key: 'name', label: 'Name', kind: 'text', required: true, placeholder: 'Toyota Yaris — ΙΖΚ 1234' },
          { key: 'category', label: 'Category', kind: 'select', required: true, options: [
            { value: 'vehicle', label: 'Vehicle' },
            { value: 'phone', label: 'Phone' },
            { value: 'laptop', label: 'Laptop' },
            { value: 'payment_card', label: 'Payment Card' },
            { value: 'equipment', label: 'Equipment' },
            { value: 'other', label: 'Other' },
          ] },
          { key: 'identifier', label: 'Identifier', kind: 'text', placeholder: 'Plate / IMEI / serial / last 4' },
          { key: 'acquisition_type', label: 'Acquired As', kind: 'select', options: [
            { value: 'owned', label: 'Owned' },
            { value: 'leased', label: 'Leased' },
            { value: 'financed', label: 'Financed' },
          ] },
          { key: 'cost', label: 'Cost (€)', kind: 'number', placeholder: '14500' },
          { key: 'supplier', label: 'Supplier', kind: 'text' },
        ],
      },
    ],
  },
  {
    id: 'docs',
    capability: 'workspace.read',
    name: 'Workspace Docs',
    description: 'Search, write, and propose edits to your workspace\'s internal documents, and fill in the audit and document templates you keep in the knowledge base.',
    icon: 'FileText',
    tool_ids: ['search_workspace_docs', 'manage_docs', 'document_templates'],
    quick_starts: [
      { label: 'Search docs', description: 'Find something in your docs', prompt: 'Search my workspace documents for…', icon: 'Search' },
      {
        label: 'Our Templates', description: 'List the audit and document templates we keep', icon: 'ListChecks',
        prompt: 'List the document templates we keep in Audits & Templates, with what each one is for.',
        done: 'Here are the templates we keep.',
        run: { tool: 'document_templates', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Fill in a template', description: 'Generate a document from one of our templates', icon: 'FileText',
        prompt: 'Generate a document from one of our Audits & Templates templates — show me the list first, then fill the one I pick.',
      },
      {
        label: 'Write a doc', description: 'Draft a new internal doc', icon: 'Plus',
        prompt: 'Write a workspace doc about…',
        done: 'I\'ve drafted that doc for you.',
        promptTemplate: 'Write a workspace doc titled "{{title}}".',
        run: { tool: 'manage_docs', fixedArgs: { action: 'create' } },
        // Hand-written rather than autoFields: the schema's proposed_content / reason /
        // doc_id belong to the `suggest_edit` branch and mean nothing when creating.
        form: [
          { key: 'title', label: 'Title', kind: 'text', required: true, placeholder: 'Returns policy' },
          { key: 'content', label: 'Content', kind: 'textarea', placeholder: 'Leave empty to have the agent draft it.' },
          { key: 'category', label: 'Category', kind: 'text', placeholder: 'Operations' },
          { key: 'tags', label: 'Tags', kind: 'tags', placeholder: 'One per line, or comma-separated' },
          { key: 'status', label: 'Status', kind: 'select', default: 'draft', options: [
            { value: 'published', label: 'Published' },
            { value: 'draft', label: 'Draft' },
          ] },
        ],
      },
    ],
  },
  {
    id: 'messaging',
    capability: 'inbox.use',
    name: 'WhatsApp',
    description: 'Send WhatsApp messages to customers via your connected channels (send asks to Approve first).',
    icon: 'Send',
    moduleSlug: 'messaging',
    tool_ids: ['manage_messaging'],
    quick_starts: [
      {
        label: 'My Channels', description: 'List connected WhatsApp numbers', icon: 'ListChecks',
        prompt: 'List my connected WhatsApp channels.',
        done: 'I\'ve pulled up your connected WhatsApp numbers.',
        run: { tool: 'manage_messaging', fixedArgs: { action: 'list_channels' } },
      },
      {
        label: 'Send a message', description: 'Send a WhatsApp to a customer', icon: 'Send',
        prompt: 'Send a WhatsApp message — ask me for the number and the text.',
        done: 'I\'ve sent that WhatsApp message.',
        promptTemplate: 'Send a WhatsApp to {{to}}: {{content}}',
        // `confirm` is deliberately absent — the tool previews and the Approve/Decline
        // card supplies it (invariant 9). A quick-start must never pre-approve a send.
        run: { tool: 'manage_messaging', fixedArgs: { action: 'send' } },
        form: [
          { key: 'to', label: 'To (Phone)', kind: 'text', required: true, placeholder: '+30 69XXXXXXXX' },
          { key: 'content', label: 'Message', kind: 'textarea', required: true },
        ],
      },
    ],
  },
  {
    id: 'crm',
    capability: 'crm.view',
    name: 'CRM',
    description: 'Add companies from a VAT/ΑΦΜ (ΑΑΔΕ/VIES) and refresh existing companies from ΑΑΔΕ.',
    icon: 'Building2',
    moduleSlug: 'crm',
    tool_ids: ['create_company_from_vat', 'enrich_company_from_aade', 'manage_crm', 'manage_deal', 'manage_leads', 'customer_health', 'manage_counterparty_bank_account', 'manage_service_visits', 'manage_warranties', 'manage_merchandise'],
    quick_starts: [
      { label: 'Company from VAT', description: 'Look up a VAT/ΑΦΜ and add the company', prompt: 'Add a company to the CRM from a VAT or ΑΦΜ number — ask me for it.', icon: 'Plus' },
      {
        label: 'How is a customer doing?', description: 'Value, replies owed, money outstanding, what is open', icon: 'Activity',
        prompt: 'How is one of our customers doing? Ask me which.',
        done: 'Here is where that customer stands.',
        promptTemplate: 'How is {{company_query}} doing?',
        run: { tool: 'customer_health' },
        autoFields: true,
      },
      {
        label: 'Leads to Chase Today', description: 'Follow-ups and tasks due today or overdue', icon: 'UserPlus',
        prompt: 'Which leads should I chase today?',
        done: 'Here are the leads whose follow-up or task is due.',
        promptTemplate: 'Which leads should I chase today?',
        run: { tool: 'manage_leads', fixedArgs: { action: 'list', attention: true } },
      },
      {
        label: 'Deal Pipeline', description: 'Open deals and the weighted forecast', icon: 'FolderKanban',
        prompt: 'Show me the deal pipeline.',
        done: 'I\'ve pulled up your deal pipeline with the weighted forecast.',
        promptTemplate: 'Show me the deal pipeline.',
        run: { tool: 'manage_deal' },
        // autoFields derives the `action` select (list / forecast / create / move / lose) from the
        // manifest. Hand-mirroring an enum into a form is how options end up as values no schema
        // accepts — the tool file stays the source.
        autoFields: true,
      },
      {
        label: 'Visits to Invoice', description: 'Service visits with no invoice yet', icon: 'Banknote',
        prompt: 'Which service visits are waiting for an invoice?',
        done: 'Here are the service visits with no invoice yet.',
        promptTemplate: 'Which service visits are waiting for an invoice?',
        run: { tool: 'manage_service_visits', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Warranty Programs', description: 'What each brand promises, and its terms', icon: 'ShieldCheck',
        prompt: 'Which warranties do we give, and for which brands?',
        done: 'Here are the warranties we give.',
        promptTemplate: 'Which warranties do we give, and for which brands?',
        run: { tool: 'manage_warranties', fixedArgs: { action: 'list_programs' } },
      },
      {
        label: 'Merchandise', description: 'Who has which stands, boards and catalogues', icon: 'Package',
        prompt: 'Which merchandise do we have out, and who has it?',
        done: 'Here is the merchandise and who has it.',
        promptTemplate: 'Which merchandise do we have out, and who has it?',
        run: { tool: 'manage_merchandise', fixedArgs: { action: 'list' } },
      },
      { label: 'Refresh from ΑΑΔΕ', description: 'Update an existing company from ΑΑΔΕ', prompt: 'Refresh a company\'s details from ΑΑΔΕ — I\'ll tell you which one.', icon: 'RefreshCw' },
      {
        label: 'Add a contact', description: 'Add a person to the CRM', icon: 'UserPlus',
        prompt: 'Add a new contact to the CRM — I\'ll give you their details.',
        done: 'I\'ve added that person to your CRM.',
        promptTemplate: 'Add {{name}} to the CRM.',
        run: { tool: 'manage_crm', fixedArgs: { action: 'create_contact' } },
        form: [
          { key: 'name', label: 'Full Name', kind: 'text', required: true, placeholder: 'Μαρία Παπαδοπούλου' },
          { key: 'email', label: 'Email', kind: 'text' },
          { key: 'phone', label: 'Phone', kind: 'text' },
          { key: 'company_name', label: 'Company', kind: 'text' },
        ],
      },
      {
        label: 'Log an activity', description: 'Record a note/call on a contact', icon: 'Pencil',
        prompt: 'Log an activity on a contact — e.g. that I called them.',
        done: 'I\'ve logged that activity against the contact.',
        promptTemplate: 'Log a {{kind}} on {{contact_query}}: {{note}}',
        run: { tool: 'manage_crm', fixedArgs: { action: 'log_activity' } },
        form: [
          { key: 'contact_query', label: 'Contact', kind: 'text', required: true, help: 'Name, email or phone — the tool resolves it.' },
          // manage_crm.kind — the four activity types the schema accepts.
          { key: 'kind', label: 'Activity', kind: 'select', default: 'note', options: [
            { value: 'note', label: 'Note' },
            { value: 'call', label: 'Call' },
            { value: 'email', label: 'Email' },
            { value: 'meeting', label: 'Meeting' },
          ] },
          { key: 'title', label: 'Title', kind: 'text', placeholder: 'Called about the Voula quote' },
          { key: 'note', label: 'Details', kind: 'textarea' },
        ],
      },
      {
        label: 'Find Duplicates', description: 'Contacts or companies entered twice, ready to merge', icon: 'Users',
        prompt: 'Find duplicate records in the CRM.',
        done: 'Here are the likely duplicates. Tell me which to merge and which record to keep.',
        promptTemplate: 'Find duplicate {{record_type}} records in the CRM.',
        run: { tool: 'manage_crm', fixedArgs: { action: 'find_duplicates' } },
        form: [
          { key: 'record_type', label: 'Records', kind: 'select', default: 'contact', options: [
            { value: 'contact', label: 'Contacts' },
            { value: 'company', label: 'Companies' },
          ] },
        ],
      },
      {
        label: 'Bank Accounts', description: 'See or add where we pay a counterparty', icon: 'Landmark',
        prompt: 'Show me the bank accounts on file for one of our counterparties — I will say which.',
        done: 'Here are the bank accounts on file.',
        promptTemplate: 'Show the bank accounts on file for {{company_query}}.',
        run: { tool: 'manage_counterparty_bank_account', fixedArgs: { action: 'list' } },
        form: [
          { key: 'company_query', label: 'Counterparty', kind: 'text', required: true, help: 'Company name — Greek or Latin spelling both resolve.' },
        ],
      },
    ],
  },
  {
    id: 'finance',
    capability: 'finance.manage',
    name: 'Finance',
    description: 'Ask about invoices and customer balances — "what does ACME owe?", "show unpaid invoices". Read-only.',
    icon: 'Wallet',
    moduleSlug: 'sales-finance',
    tool_ids: ['manage_finance'],
    quick_starts: [
      {
        label: 'Unpaid Invoices', description: 'List invoices still owed', icon: 'FileText',
        prompt: 'Show me all unpaid invoices.',
        done: 'I\'ve pulled up the invoices still owed.',
        promptTemplate: 'Show me unpaid {{direction}} invoices.',
        run: { tool: 'manage_finance', fixedArgs: { action: 'list_invoices', unpaid_only: true } },
        form: [
          // manage_finance.direction — sales (money IN) vs purchase (money OUT). The two
          // are opposite sides of the trade and must never be netted together, so the
          // filter is offered explicitly rather than guessed from the sentence.
          { key: 'direction', label: 'Direction', kind: 'select', default: 'in', options: [
            { value: 'in', label: 'Sales — Owed to Us' },
            { value: 'out', label: 'Purchases — we owe' },
          ] },
        ],
      },
      {
        label: 'Customer Balance', description: 'What does a customer owe?', icon: 'Wallet',
        prompt: 'What is the open balance for a customer? Help me pick which one.',
        done: 'I\'ve worked out what that customer owes.',
        promptTemplate: 'What is the open balance for {{customer_name}}?',
        run: { tool: 'manage_finance', fixedArgs: { action: 'customer_balance' } },
        form: [
          { key: 'customer_name', label: 'Customer', kind: 'text', required: true, placeholder: 'ACME AE' },
        ],
      },
      {
        label: 'Recent Orders', description: 'List orders across the workspace', icon: 'ShoppingCart',
        prompt: 'List our recent orders.',
        done: 'I\'ve pulled up your recent orders.',
        run: { tool: 'manage_finance', fixedArgs: { action: 'list_orders' } },
      },
    ],
  },
  {
    id: 'email-marketing',
    capability: 'marketing.email',
    name: 'Email Marketing',
    description: 'Compose draft email campaigns, write their subject, preview text and body, and check them before sending.',
    icon: 'Mail',
    moduleSlug: 'email-marketing',
    tool_ids: ['manage_email_campaign'],
    quick_starts: [
      // Drafting needs a template_id + category_ids that only `list_templates` and the
      // CRM categories can supply, so it stays a prompt.
      { label: 'Draft a campaign', description: 'Compose a draft campaign to a CRM audience', prompt: 'Draft an email campaign — show me my templates and audience categories first.', icon: 'Plus' },
      {
        label: 'Write campaign copy', description: 'Subject options, preview text and a body outline', icon: 'Pencil',
        prompt: 'Write the copy for an email campaign.',
        done: 'I\'ve drafted three subject lines, the preview text and a body outline, each checked against the email writing rules.',
        run: { tool: 'manage_email_campaign', fixedArgs: { action: 'write_copy' } },
        form: [
          { key: 'brief', label: 'What Is the Email About?', kind: 'text', required: true, placeholder: 'Our new 120x120 porcelain range is in the showroom; invite architects to see it' },
          { key: 'audience', label: 'Who Receives It', kind: 'text', placeholder: 'Architects and interior designers in Athens' },
        ],
      },
      {
        label: 'Check before sending', description: 'Template, links, subject, sender and reply-to',
        prompt: 'Check my draft email campaign before I send it — list my campaigns first so I can pick one.', icon: 'BadgeCheck',
      },
      {
        label: 'My Campaigns', description: 'List recent email campaigns', icon: 'ListChecks',
        prompt: 'List my recent email campaigns and their status.',
        done: 'I\'ve pulled up your recent campaigns and where each one stands.',
        run: { tool: 'manage_email_campaign', fixedArgs: { action: 'list' } },
      },
      {
        label: 'My Templates', description: 'List available email templates', icon: 'Palette',
        prompt: 'List my email templates.',
        done: 'I\'ve pulled up your email templates.',
        run: { tool: 'manage_email_campaign', fixedArgs: { action: 'list_templates' } },
      },
    ],
  },
  {
    id: 'job-research',
    name: 'Job Research',
    description: 'Background job-discovery agent across Google Jobs, Perplexity, RSS + career pages with a consolidated daily digest.',
    icon: 'Briefcase',
    moduleSlug: 'job-research',
    tool_ids: ['track_job_search', 'list_my_job_searches', 'find_jobs', 'get_job_digest_preview', 'manage_job_sites'],
    quick_starts: [
      {
        label: 'Track a job search', description: 'Start a background search with a daily digest', icon: 'Plus',
        prompt: 'Track a new job search for me.',
        promptTemplate: 'Track a job search for "{{keywords}}"{{remote}} and send me a daily digest. Confirm the scope before saving.',
        form: [
          { key: 'keywords', label: 'Role / Keywords', kind: 'text', required: true, placeholder: 'senior python developer' },
          { key: 'remote', label: 'Remote only?', kind: 'select', default: ' (remote only)', options: [
            { value: ' (remote only)', label: 'Remote Only' },
            { value: '', label: 'Any Location' },
          ] },
        ],
      },
      {
        label: 'My Job Searches', description: 'List your active searches', icon: 'ListChecks',
        prompt: 'List my job searches.',
        done: 'I\'ve pulled up your active job searches.',
        run: { tool: 'list_my_job_searches' },
      },
      {
        label: 'Preview Digest', description: "Today's consolidated digest", icon: 'Newspaper',
        prompt: "Preview today's job digest.",
        done: 'I\'ve built today\'s digest — here\'s the preview.',
        run: { tool: 'get_job_digest_preview' },
      },
      {
        label: 'Which job boards?', description: 'List the searched job sites', icon: 'Globe',
        prompt: 'Which job boards do you search?',
        done: 'Here are the job boards I search for you.',
        run: { tool: 'manage_job_sites', fixedArgs: { action: 'list' } },
      },
    ],
  },
  {
    id: 'signals-hiring',
    name: 'Hiring Signals',
    description: 'Who started hiring for a role or skill, read from public company job boards, with standing alerts.',
    icon: 'UserPlus',
    moduleSlug: 'signals-hiring',
    capability: 'crm.view',
    tool_ids: ['find_hiring_companies', 'company_signals', 'manage_signal'],
    quick_starts: [
      {
        label: 'Who is hiring?', description: 'Companies hiring for a role or skill', icon: 'Search',
        prompt: 'Which companies are hiring right now?',
        promptTemplate: 'Which companies started hiring for "{{keywords}}" in the last 30 days? Say how many companies were read.',
        form: [
          { key: 'keywords', label: 'Role / Skill', kind: 'text', required: true, placeholder: 'export manager, showroom' },
        ],
      },
      {
        label: 'My Signals', description: 'Your saved signals', icon: 'ListChecks',
        prompt: 'List my saved signals.',
        done: 'Here are the signals you are watching.',
        run: { tool: 'manage_signal', fixedArgs: { action: 'list' } },
      },
      {
        label: 'New matches', description: 'What your signals found', icon: 'Building2',
        prompt: 'Show the new matches on my signals.',
        done: 'Here is what your signals found lately.',
        run: { tool: 'manage_signal', fixedArgs: { action: 'matches' } },
      },
      {
        label: 'Save a signal', description: 'Watch the market continuously', icon: 'Plus',
        prompt: 'Save a new standing signal for me.',
        done: 'Your signal is saved and will be checked every hour.',
        autoFields: true,
        run: { tool: 'manage_signal', fixedArgs: { action: 'create' } },
      },
    ],
  },
  {
    id: 'signals-technographics',
    name: 'Technology Signals',
    description: 'Who runs which ERP, e-commerce, CAD/BIM or marketing stack, detected from job ads and company homepages.',
    icon: 'Layers',
    moduleSlug: 'signals-technographics',
    capability: 'crm.view',
    tool_ids: ['find_companies_using_technology', 'company_signals', 'manage_signal'],
    quick_starts: [
      {
        label: 'Who uses it?', description: 'Companies running a technology', icon: 'Search',
        prompt: 'Find companies that use a technology.',
        done: 'Here are the companies where that technology was detected.',
        autoFields: true,
        run: { tool: 'find_companies_using_technology' },
      },
      {
        label: 'Company Stack', description: 'One company, everything we know', icon: 'Building2',
        prompt: 'What signals do we have on a company?',
        promptTemplate: 'What signals do we have on {{domain}}? Include its technologies and open roles.',
        form: [
          { key: 'domain', label: 'Website', kind: 'text', required: true, placeholder: 'refin.it' },
        ],
      },
    ],
  },
  {
    id: 'signals-intent',
    name: 'Intent Signals',
    description: 'Companies whose own hiring says they are in market: changing ERP, e-invoicing, PIM, e-commerce, showrooms, export.',
    icon: 'Radar',
    moduleSlug: 'signals-intent',
    capability: 'crm.view',
    tool_ids: ['find_companies_in_market', 'company_signals', 'manage_signal'],
    quick_starts: [
      {
        label: 'Who is in market?', description: 'Companies showing a buying signal', icon: 'Search',
        prompt: 'Which companies are in market right now?',
        promptTemplate: 'Which companies are in market for "{{use_case}}" in the last 90 days? Quote the evidence.',
        form: [
          { key: 'use_case', label: 'Use case', kind: 'text', required: true, placeholder: 'ERP, e-commerce, PIM' },
        ],
      },
      {
        label: 'Intent Matches', description: 'New matches on your signals', icon: 'ListChecks',
        prompt: 'Show the new matches on my signals.',
        done: 'Here is what your signals found lately.',
        run: { tool: 'manage_signal', fixedArgs: { action: 'matches' } },
      },
    ],
  },
  {
    id: 'signals-described',
    name: 'Described Signals',
    description: 'Describe what to watch for in plain language; an AI drafts the rules, tests them on 30 days of data and checks new items hourly.',
    icon: 'Sparkles',
    moduleSlug: 'signals-described',
    capability: 'crm.view',
    tool_ids: ['describe_signal', 'manage_signal'],
    quick_starts: [
      {
        label: 'Describe a Signal', description: 'Watch for anything, in your own words', icon: 'Sparkles',
        prompt: 'Help me set up a signal described in my own words.',
        promptTemplate: 'Create a signal for: "{{description}}". Draft the rules, test them on the last 30 days and show me the sample and the weekly credit cost before saving.',
        form: [
          { key: 'description', label: 'What to watch for', kind: 'text', required: true, placeholder: 'Tile companies opening a new showroom in Greece' },
        ],
      },
      {
        label: 'Signal Matches', description: 'New matches on your signals', icon: 'ListChecks',
        prompt: 'Show the new matches on my signals.',
        done: 'Here is what your signals found lately.',
        run: { tool: 'manage_signal', fixedArgs: { action: 'matches' } },
      },
    ],
  },
  {
    id: 'custom-fields',
    name: 'Custom Fields',
    description: 'Read, set and search your own fields on any record, see their change history, and add new fields from chat.',
    icon: 'ListChecks',
    moduleSlug: 'custom-fields',
    capability: 'crm.view',
    tool_ids: ['manage_custom_fields'],
    quick_starts: [
      {
        label: 'My Fields', description: 'Every custom field in this workspace', icon: 'ListChecks',
        prompt: 'List the custom fields in this workspace.',
        done: 'Here are your custom fields.',
        run: { tool: 'manage_custom_fields', fixedArgs: { action: 'list_fields' } },
      },
      {
        label: 'Find by a field', description: 'Records with a given value', icon: 'Search',
        prompt: 'Find records by one of my custom fields.',
        promptTemplate: 'Find the records where {{criteria}}. Use my custom fields.',
        form: [
          { key: 'criteria', label: 'What to find', kind: 'text', required: true, placeholder: 'contacts whose Customer Tier is Gold' },
        ],
      },
      {
        label: 'Add a field', description: 'A new field on a record type', icon: 'Plus',
        prompt: 'Add a new custom field for me.',
        promptTemplate: 'Add a custom field: {{field}}. Confirm the record type, field type and options with me first.',
        form: [
          { key: 'field', label: 'Field', kind: 'text', required: true, placeholder: 'a dropdown "Lead Temperature" with Hot, Warm, Cold on leads' },
        ],
      },
    ],
  },
  {
    // Employee self-service counterpart of the `hr` toolkit below. NOT adminOnly — this is for the
    // hr.self persona (an invited employee with no hr.view/hr.manage). Every action is hard-scoped
    // server-side to the caller's own hr_employees row, so it can never read a colleague.
    id: 'my-hr',
    name: 'My HR',
    description: 'Your own HR record from chat: leave balance, your absences, request time off, your documents and clock-ins.',
    icon: 'Users',
    moduleSlug: 'hr',
    tool_ids: ['manage_my_hr'],
    quick_starts: [
      {
        label: 'My Leave Balance', description: 'Allowance, taken and remaining days', icon: 'CalendarOff',
        prompt: 'How much leave do I have left?',
        done: 'I\'ve worked out your leave balance.',
        run: { tool: 'manage_my_hr', fixedArgs: { action: 'my_profile' } },
      },
      {
        label: 'My Time Off', description: 'Your absences and their approval status', icon: 'ListChecks',
        prompt: 'Show my time off and the status of each request.',
        done: 'I\'ve pulled up your absences and where each request stands.',
        run: { tool: 'manage_my_hr', fixedArgs: { action: 'my_timeoff' } },
      },
      {
        label: 'Request time off', description: 'Submit a leave request for approval', icon: 'CalendarPlus',
        prompt: 'Request time off.',
        done: 'I\'ve submitted your time-off request for approval.',
        run: { tool: 'manage_my_hr', fixedArgs: { action: 'request_timeoff' } },
        form: [
          { key: 'absence_type', label: 'Type', kind: 'select', default: 'vacation', options: [
            { value: 'vacation', label: 'Vacation' },
            { value: 'sick', label: 'Sick' },
            { value: 'unpaid', label: 'Unpaid' },
            { value: 'other', label: 'Other' },
          ] },
          { key: 'start_date', label: 'First Day', kind: 'text', required: true, placeholder: 'YYYY-MM-DD' },
          { key: 'end_date', label: 'Last Day (Inclusive)', kind: 'text', required: true, placeholder: 'YYYY-MM-DD' },
          { key: 'note', label: 'Note for HR (optional)', kind: 'textarea', placeholder: 'e.g. family trip' },
        ],
      },
      {
        label: 'My Documents', description: 'Your HR documents', icon: 'FolderKanban',
        prompt: 'List my HR documents.',
        done: 'I\'ve pulled up your HR documents.',
        run: { tool: 'manage_my_hr', fixedArgs: { action: 'my_documents' } },
      },
    ],
  },
  {
    id: 'hr',
    capability: 'hr.view',
    name: 'HR',
    description: 'Ask about your team and log absences from chat: who\'s on leave, HR overview, record a sick/vacation day, add an employee.',
    icon: 'Users',
    moduleSlug: 'hr', // HR data is owner/admin-only (hr.view); hr-api enforces regardless.
    tool_ids: ['manage_hr'],
    quick_starts: [
      {
        label: "Who's on leave", description: 'Approved absences this week', icon: 'CalendarOff',
        prompt: "Who's on leave this week?",
        done: "I've pulled up who's away this week.",
        run: { tool: 'manage_hr', fixedArgs: { action: 'who_is_on_leave' } },
      },
      {
        label: 'HR overview', description: 'Headcount, on-leave-today, pending requests', icon: 'LayoutDashboard',
        prompt: 'Give me an HR overview.',
        done: 'I\'ve pulled together the HR overview.',
        run: { tool: 'manage_hr', fixedArgs: { action: 'overview' } },
      },
      {
        label: 'List employees', description: 'The team roster with absence totals', icon: 'ListChecks',
        prompt: 'List my employees.',
        done: 'I\'ve pulled up the team roster.',
        run: { tool: 'manage_hr', fixedArgs: { action: 'list_employees' } },
      },
      {
        label: 'Record absence', description: 'Log a sick/vacation day (pending approval)', icon: 'CalendarPlus',
        prompt: 'Record an absence for an employee.',
        done: 'I\'ve recorded that absence — it\'s pending approval.',
        promptTemplate: 'Record a {{absence_type}} day for {{employee}} from {{start_date}} to {{end_date}}.',
        run: {
          tool: 'manage_hr',
          fixedArgs: { action: 'record_absence' },
          argMap: { employee: 'employee_name' },
        },
        form: [
          { key: 'employee', label: 'Employee Name', kind: 'text', required: true, placeholder: 'Maria' },
          { key: 'absence_type', label: 'Type', kind: 'select', default: 'sick', options: [
            { value: 'sick', label: 'Sick' },
            { value: 'vacation', label: 'Vacation' },
            { value: 'unpaid', label: 'Unpaid' },
            { value: 'other', label: 'Other' },
          ] },
          { key: 'start_date', label: 'Start (YYYY-MM-DD)', kind: 'text', required: true, placeholder: '2026-07-14' },
          { key: 'end_date', label: 'End (YYYY-MM-DD)', kind: 'text', required: true, placeholder: '2026-07-14' },
        ],
      },
    ],
  },
  {
    id: 'stock',
    capability: 'warehouse.manage',
    name: 'Stock',
    description: 'Check inventory and adjust stock from chat: what\'s low, how many of an item you have, receive/issue/set quantities, recent movements.',
    icon: 'Package',
    moduleSlug: 'stock', // writes require finance-manager (owner/admin); stock-api enforces regardless.
    tool_ids: ['manage_stock', 'manage_receiving'],
    quick_starts: [
      {
        label: 'Low Stock', description: 'Items at/below reorder point', icon: 'AlertTriangle',
        prompt: "What's low on stock?",
        done: 'I\'ve pulled up everything at or below its reorder point.',
        run: { tool: 'manage_stock', fixedArgs: { action: 'list_low_stock' } },
      },
      {
        label: 'Stock Overview', description: 'Items, warehouses, low/out-of-stock', icon: 'LayoutDashboard',
        prompt: 'Give me a stock overview.',
        done: 'I\'ve pulled together your stock overview.',
        run: { tool: 'manage_stock', fixedArgs: { action: 'overview' } },
      },
      {
        label: 'Check an item', description: 'On-hand & available for a product', icon: 'Search',
        prompt: 'Check stock for an item.',
        done: 'I\'ve checked what\'s on hand for that item.',
        promptTemplate: 'How many "{{item}}" do we have in stock?',
        run: { tool: 'manage_stock', fixedArgs: { action: 'check_stock' }, argMap: { item: 'item_query' } },
        form: [
          { key: 'item', label: 'Item Name or SKU', kind: 'text', required: true, placeholder: 'Oak plank' },
        ],
      },
      {
        label: 'Deliveries Waiting', description: 'Supplier movements not confirmed yet', icon: 'Truck',
        prompt: 'Which supplier deliveries are waiting for us to confirm?',
        done: 'I\'ve listed the supplier movements still waiting for a receipt.',
        run: { tool: 'manage_receiving', fixedArgs: { action: 'waiting' } },
      },
      {
        label: 'Receiving Differences', description: 'Short, over or damaged deliveries', icon: 'AlertTriangle',
        prompt: 'Which deliveries had differences that are still open?',
        done: 'I\'ve listed the open receiving differences.',
        run: { tool: 'manage_receiving', fixedArgs: { action: 'differences' } },
      },
      {
        label: 'Delivery Notes to Invoice', description: 'Issued notes no invoice bills yet', icon: 'FileText',
        prompt: 'Which delivery notes have not been invoiced yet?',
        done: 'I\'ve listed the issued delivery notes with no invoice.',
        run: { tool: 'manage_receiving', fixedArgs: { action: 'uninvoiced_notes' } },
      },
      {
        label: 'Receive stock', description: 'Add received units to an item', icon: 'PackagePlus',
        prompt: 'Receive stock for an item.',
        done: 'I\'ve booked those units into stock.',
        promptTemplate: 'Receive {{quantity}} units of "{{item}}" into stock.',
        run: {
          tool: 'manage_stock',
          fixedArgs: { action: 'adjust_stock', direction: 'in' },
          argMap: { item: 'item_query' },
          coerce: { quantity: 'number' },
        },
        form: [
          { key: 'item', label: 'Item Name or SKU', kind: 'text', required: true, placeholder: 'White tile 60x60' },
          { key: 'quantity', label: 'Quantity', kind: 'number', required: true, placeholder: '50' },
        ],
      },
    ],
  },
  {
    id: 'website-embed',
    capability: 'marketing.seo',
    name: 'Your Website',
    // All users, 0 credits — DB reads over the same derivations the widget itself gates on.
    description: 'Put your products on your own website. Check whether a product is ready for the embed, get the paste-ready snippet, and see what the widget is doing and costing.',
    icon: 'Code2',
    tool_ids: ['embed_readiness', 'embed_overview'],
    quick_starts: [
      {
        label: 'Ready for my site?', description: 'What a product still needs to be embeddable', icon: 'Code2',
        prompt: 'Is one of my products ready to show on my own website?',
        done: 'I\'ve checked what that product still needs to be embeddable.',
        promptTemplate: 'Is "{{product_name}}" ready to show on my own website? Give me the snippet if it is.',
        run: { tool: 'embed_readiness', argMap: { product_name: 'product_name' } },
        form: [
          { key: 'product_name', label: 'Product Name', kind: 'text', required: true, placeholder: 'Fenwick lounge chair' },
        ],
      },
      {
        // autoFields surfaces the `days` window rather than hand-mirroring it — the manifest is the
        // source for what a form may offer, and a hand-written field is how an option drifts out of
        // step with the schema that accepts it.
        label: 'Is my embed live?', description: 'Keys, activity and what it costs', icon: 'Globe',
        prompt: 'Is my website embed live, what is it doing, and what is it costing me?',
        done: 'I\'ve checked your embed — the keys, the activity and what it costs.',
        run: { tool: 'embed_overview' },
        autoFields: true,
      },
    ],
  },
  {
    id: 'knowledge-graph',
    capability: 'workspace.read',
    name: 'Product Intelligence',
    // All users, 0 credits — DB-only RPC reads over relationships that already exist.
    // supplier_overview is finance data and is admin/owner-gated at the agent-chat
    // push site; the rest bind for everyone, so the cluster itself is not adminOnly.
    description: 'Answer "where did this come from?" from data you already have: provenance, price history, which projects use a product, and brand / customer / supplier overviews.',
    icon: 'Network',
    tool_ids: [
      'product_provenance', 'product_price_history', 'projects_using_product',
      'products_in_project', 'customer_overview', 'supplier_overview',
      'products_by_brand', 'brand_overview', 'related_products', 'find_products_by_spec',
      'price_my_spec',
      'search_crm_by_kad',
    ],
    quick_starts: [
      {
        label: 'Product Provenance', description: 'Where a product came from', icon: 'Network',
        prompt: 'Show the provenance of a product.',
        done: 'I\'ve traced where that product came from.',
        promptTemplate: 'Where did "{{product}}" come from? Show its provenance.',
        run: { tool: 'product_provenance', argMap: { product: 'sku' } },
        form: [
          { key: 'product', label: 'Product Name or SKU', kind: 'text', required: true, placeholder: 'White tile 60x60' },
        ],
      },
      {
        label: 'Brand Overview', description: 'Everything about one brand', icon: 'Building2',
        prompt: 'Give me an overview of a brand.',
        done: 'I\'ve pulled together everything on that brand.',
        promptTemplate: 'Give me a brand overview for "{{brand}}".',
        run: { tool: 'brand_overview', argMap: { brand: 'brand_name' } },
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Marazzi' },
        ],
      },
      {
        // NOT a `run:` quick-start. find_products_by_spec takes NUMERIC RANGES
        // (ip_min, pei_min, thickness_min/max, wattage_min/max) — it has no free-text
        // param at all, so the single "Specification" box this used to collect was
        // dropped on the floor and the tool ran unfiltered. Prose goes to the agent,
        // which translates "IP65, at least 10mm" into the ranges.
        label: 'Find by spec', description: 'Look products up by specification', icon: 'FileSearch',
        prompt: 'Find products by spec.',
        promptTemplate: 'Find products matching this spec: {{spec}}',
        form: [
          { key: 'spec', label: 'Specification', kind: 'text', required: true, placeholder: 'IP65 or better, at least 10mm thick' },
        ],
      },
      {
        // Prose, not a `run:` quick-start, for the same reason as "Find by spec" above but more so:
        // `spec` is a free-form key/value record, and a single text box cannot fill it. The agent
        // turns "a lounge armchair in linen, sunset" into product_type + spec, which is the one
        // translation step a form genuinely cannot do.
        label: 'Price a spec', description: 'What would this cost?', icon: 'Tag',
        prompt: 'Price a specification against our catalogue.',
        promptTemplate: 'What would this cost: {{spec}}? If we do not have it, say so rather than estimating.',
        form: [
          { key: 'spec', label: 'What are you after', kind: 'text', required: true, placeholder: 'a lounge armchair in linen, sunset' },
        ],
      },
      {
        // autoFields surfaces the `match` enum (exact | prefix) — searching a ΚΑΔ
        // sector ("46") versus an exact code ("46.73.10") is the whole point of that
        // parameter, and it had no UI at all.
        label: 'Search by ΚΑΔ', description: 'CRM companies with an activity code', icon: 'Search',
        prompt: 'Which companies in our CRM have a given ΚΑΔ activity code?',
        done: 'I\'ve found the CRM companies carrying that activity code.',
        run: { tool: 'search_crm_by_kad' },
        autoFields: true,
        form: [
          { key: 'kad', label: 'ΚΑΔ code', kind: 'text', required: true, placeholder: '46.73.10 or 46' },
        ],
      },
    ],
  },
  {
    id: 'flows-toolkit',
    capability: 'workspace.manage',
    name: 'Flows',
    // Module-gated flows-toolkit + per-workspace entitlement enforced inside the tool.
    description: 'Manage workspace automations from chat: list your flows, create a simple trigger → action flow, pause/resume one, or remove it.',
    icon: 'Workflow',
    moduleSlug: 'flows-toolkit',
    tool_ids: ['manage_flows'],
    quick_starts: [
      {
        // "the automations running in this workspace" was a promise this tool cannot keep. It
        // lists the workspace's OWN flows; the platform's built-in automations are the operator's
        // global set, which is invisible here by design. Most workspaces have built none, so the
        // old copy announced success over an empty list and read as a bug.
        label: 'My Flows', description: 'Automations this workspace has built', icon: 'ListChecks',
        prompt: 'List my flows.',
        done: 'I\'ve pulled up the automations this workspace has built.',
        run: { tool: 'manage_flows', fixedArgs: { action: 'list' } },
      },
      {
        // Deliberately NOT a `run:` quick-start. `create` needs a structured
        // `actions: [{action_type, config}]` array and a `trigger_type` drawn from the
        // tenant-safe vocabulary — neither is expressible as free text.
        label: 'Create a flow', description: 'Trigger → action automation', icon: 'Plus',
        prompt: 'Create a new flow.',
        promptTemplate: 'Create a flow named "{{name}}" that runs when {{trigger}} and then {{what_it_does}}.',
        form: [
          { key: 'name', label: 'Flow Name', kind: 'text', required: true, placeholder: 'Notify me on new quote' },
          { key: 'trigger', label: 'When should it run?', kind: 'text', required: true, placeholder: 'a quote is approved' },
          { key: 'what_it_does', label: 'What should it do?', kind: 'text', required: true, placeholder: 'send me a notification' },
        ],
      },
      {
        // Also not a `run:`. toggle requires `flow_id` (a UUID) — the tool returns
        // "flow_id is required to toggle a flow" for anything else, which is exactly
        // what this quick-start used to send it, every time. Resolving a name to an id
        // needs a list first, so it goes through the agent.
        label: 'Pause a flow', description: 'Turn an automation off', icon: 'CalendarOff',
        prompt: 'Pause one of my flows.',
        promptTemplate: 'Pause the flow "{{name}}".',
        form: [
          { key: 'name', label: 'Flow Name', kind: 'text', required: true, placeholder: 'Notify me on new quote' },
        ],
      },
    ],
  },
  {
    id: 'social',
    capability: 'marketing.seo',
    name: 'Social',
    description: 'Publish and schedule posts to your connected social accounts, find the best time to post, and pull post / account analytics.',
    icon: 'Share2',
    moduleSlug: 'social-media',
    tool_ids: ['manage_social'],
    quick_starts: [
      {
        label: 'My Accounts', description: 'Connected social accounts', icon: 'Users',
        prompt: 'List my connected social accounts.',
        done: 'I\'ve pulled up your connected social accounts.',
        run: { tool: 'manage_social', fixedArgs: { action: 'list_accounts' } },
      },
      {
        label: 'Write a post', description: 'Three drafts in your voice, checked against the channel rules', icon: 'Pencil',
        prompt: 'Write a social post for my connected accounts.',
        promptTemplate: 'Write a {{format}} post about: {{topic}}. List my connected accounts first, draft it for the right one, and show every variant with its warnings. Do not publish.',
        form: [
          { key: 'topic', label: 'What Is It About?', kind: 'text', required: true, placeholder: 'The Kifisia bathroom we finished in 120x120 porcelain' },
          { key: 'format', label: 'Format', kind: 'select', default: 'photo', options: [
            { value: 'photo', label: 'Photo' },
            { value: 'carousel', label: 'Carousel' },
            { value: 'reel', label: 'Reel' },
            { value: 'video', label: 'Video' },
            { value: 'text', label: 'Text Only' },
            { value: 'story', label: 'Story' },
          ] },
        ],
      },
      {
        label: 'Plan my week', description: 'A week of post angles from your mix, articles and proof', icon: 'CalendarPlus',
        prompt: 'Plan my social posts for next week. Get the planning inputs first, propose the week, and save it only when I agree.',
      },
      {
        label: 'What is working', description: 'Each post against your own median, by hook type', icon: 'Gauge',
        prompt: 'What is working on my social accounts?',
        done: 'Here is how each post did against your own usual, and which hook types are pulling their weight.',
        run: { tool: 'manage_social', fixedArgs: { action: 'audit' } },
      },
      {
        label: 'Article to Posts', description: 'Turn a finished article into one draft per account', icon: 'Newspaper',
        prompt: 'Turn one of my articles into social posts.',
        done: 'Here are your recent finished articles. Pick one and I will write a draft for each connected account.',
        run: { tool: 'manage_social', fixedArgs: { action: 'repurpose' } },
      },
      {
        label: 'Publish a post', description: 'Post now to a connected account', icon: 'Megaphone',
        prompt: 'Publish a social post.',
        done: 'I\'ve published that post.',
        promptTemplate: 'Publish this post: {{content}}',
        // `manage_social` wants `caption`, plus `account_id` OR `platform` to resolve the
        // target. The form collected `content` and nothing else, and because `run` is present
        // ToolkitFormModal takes the DETERMINISTIC branch — promptTemplate is never used, so
        // the LLM never got a chance to remap it. The user typed their post, hit go, and got
        // "caption is required" every single time. This is the only Publish control in the
        // product.
        run: { tool: 'manage_social', fixedArgs: { action: 'publish' }, argMap: { content: 'caption' } },
        form: [
          { key: 'content', label: 'Post Content', kind: 'text', required: true, placeholder: 'Our new porcelain range just landed…' },
          { key: 'platform', label: 'Publish to', kind: 'select', required: true, default: 'instagram', options: [
            { value: 'instagram', label: 'Instagram' },
            { value: 'facebook', label: 'Facebook' },
            { value: 'linkedin', label: 'LinkedIn' },
          ] },
        ],
      },
      {
        label: 'Best Time to Post', description: 'When your audience is active', icon: 'CalendarPlus',
        prompt: 'When is the best time to post?',
        done: 'I\'ve worked out when your audience is most active.',
        run: { tool: 'manage_social', fixedArgs: { action: 'best_time' } },
      },
      // The tool has answered both of these since it shipped and the toolkit offered neither, so
      // the only way to reach the analytics this workspace pays Zernio for was to guess the
      // sentence. Both emit chunks AgentHub already titles (social_post_analytics,
      // social_insights), which is what makes a direct `run` render instead of going quiet.
      {
        label: 'Post Analytics', description: 'Engagement on everything you published', icon: 'BarChart3',
        prompt: 'Show me the analytics for my social posts.',
        done: 'I have pulled the engagement figures for your posts.',
        run: { tool: 'manage_social', fixedArgs: { action: 'post_analytics' } },
      },
      {
        label: 'Audience Insights', description: 'Followers and reach per account', icon: 'Users',
        prompt: 'How is my social audience doing?',
        done: 'I have pulled your follower and reach figures.',
        run: { tool: 'manage_social', fixedArgs: { action: 'account_insights' } },
      },
    ],
  },
  {
    id: 'social-research',
    capability: 'marketing.seo',
    name: 'Social Research',
    description: 'See what is already working on TikTok and Instagram before you post: find viral videos for a keyword, break one down into its hook and structure, read what its comments ask for, follow competitors, and A/B test two of your own posts. Runs on your own ScrapeCreators key.',
    icon: 'Radar',
    moduleSlug: 'social-research',
    tool_ids: ['find_viral_posts', 'decode_social_post', 'track_social_creator', 'social_ab_test'],
    quick_starts: [
      {
        label: 'Find Viral Posts', description: 'High-performing public videos for a keyword', icon: 'Flame',
        prompt: 'Find viral TikTok videos about bathroom renovation.',
        done: 'Here are the posts that performed for that keyword.',
        promptTemplate: 'Find viral {{platform}} videos about {{query}}.',
        run: { tool: 'find_viral_posts' },
        autoFields: true,
        form: [
          { key: 'query', label: 'Keyword', kind: 'text', required: true, placeholder: 'bathroom renovation', help: 'On TikTok a leading # searches a hashtag.' },
        ],
      },
      {
        label: 'Decode a Post', description: 'Hook, structure and a reusable template', icon: 'FileSearch',
        prompt: 'Break down this post for me.',
        done: 'I have broken the post down.',
        promptTemplate: 'Break down this post: {{url}}',
        run: { tool: 'decode_social_post', fixedArgs: { analysis: 'hook_breakdown' } },
        autoFields: true,
        form: [
          { key: 'url', label: 'Post Link', kind: 'text', required: true, placeholder: 'https://www.tiktok.com/@creator/video/…' },
        ],
      },
      {
        label: 'Read the Comments', description: 'Questions, complaints and ideas in a post\'s comments', icon: 'Inbox',
        prompt: 'What are people saying in the comments of this post?',
        done: 'I have read the comments and grouped them.',
        promptTemplate: 'What are people saying in the comments of {{url}}?',
        run: { tool: 'decode_social_post', fixedArgs: { analysis: 'comments' } },
        autoFields: true,
        form: [
          { key: 'url', label: 'Post Link', kind: 'text', required: true, placeholder: 'https://www.instagram.com/reel/…' },
        ],
      },
      {
        label: 'Track a Creator', description: 'Follow a competitor and read their recent posts', icon: 'UserPlus',
        prompt: 'Track a creator for me.',
        done: 'I am now tracking that creator and have read their recent posts.',
        promptTemplate: 'Track {{handle}} on {{platform}}.',
        run: { tool: 'track_social_creator', fixedArgs: { action: 'track' } },
        autoFields: true,
        form: [
          { key: 'platform', label: 'Platform', kind: 'select', required: true, options: [
            { value: 'tiktok', label: 'Tiktok' },
            { value: 'instagram', label: 'Instagram' },
          ] },
          { key: 'handle', label: 'Handle or Profile Link', kind: 'text', required: true, placeholder: '@creator' },
        ],
      },
      {
        label: 'Tracked Creators', description: 'The creators you follow', icon: 'Users',
        prompt: 'Which creators am I tracking?',
        done: 'Here are the creators you are tracking.',
        run: { tool: 'track_social_creator', fixedArgs: { action: 'list' } },
      },
      {
        label: 'A/B Tests', description: 'Which variant is ahead', icon: 'BarChart3',
        prompt: 'How are my A/B tests doing?',
        done: 'Here is where your A/B tests stand.',
        run: { tool: 'social_ab_test', fixedArgs: { action: 'results' } },
      },
    ],
  },
  {
    id: 'field-registry',
    capability: 'workspace.manage',
    name: 'Field Registry',
    // No role holds platform.admin, so the cluster gate is workspace.manage; agent-chat binds the tools only for a platform operator.
    description: 'Work the Admin → Field Roles queue: resolve merge conflicts, decide role suggestions from ingestion, and review fields still on their first heuristic role. Every decision is logged and reversible.',
    icon: 'BadgeCheck',
    adminOnly: true,
    tool_ids: ['field_review_queue', 'field_review_apply'],
    quick_starts: [
      {
        label: 'Review the field roles', description: 'Work through what is waiting', icon: 'BadgeCheck',
        prompt: 'Work through the Field Roles review queue: decide what the evidence supports and tell me what you left for me.',
        done: 'I\'ve worked through the Field Roles queue.',
      },
      {
        label: 'What is waiting?', description: 'Show the queue without deciding', icon: 'ListChecks',
        prompt: 'Show me what is waiting on Field Roles, without deciding anything yet.',
        done: 'Here is what is waiting on Field Roles.',
      },
    ],
  },
  {
    id: 'ops-desk',
    capability: 'workspace.manage',
    name: 'Agent Ops',
    description: 'Work the Admin → Agent Ops cases: hand what looks broken to Stark, who investigates and fixes what is safe to fix, then to Veritas, who verifies the answer. What needs a person is left on the case. Also reports the weekly self-maintenance of the platform servers and can request a run, and runs the SEO writer benchmark, whose regressions arrive here as cases.',
    icon: 'ShieldCheck',
    adminOnly: true,
    tool_ids: ['ops_cases', 'ask_stark', 'ask_veritas', 'server_maintenance_status', 'request_server_maintenance', 'writer_bench', 'platform_jobs'],
    quick_starts: [
      {
        label: 'Review Open Cases', description: 'Stark investigates, Veritas verifies', icon: 'ShieldCheck',
        prompt: 'Review the open Agent Ops cases: hand each to Stark, then Veritas, and tell me what is left for me.',
        done: 'I\'ve worked through the open Agent Ops cases.',
      },
      {
        label: 'What Looks Broken?', description: 'List the cases without working them', icon: 'ListChecks',
        prompt: 'List the open Agent Ops cases, worst first, without working them yet.',
        done: 'Here are the open Agent Ops cases.',
      },
      {
        label: 'Writer Benchmark', description: 'Each case against its baseline', icon: 'BadgeCheck',
        prompt: 'Show me the SEO writer benchmark: each case, its baseline and its latest score.',
        done: 'Here is the writer benchmark.',
        run: { tool: 'writer_bench', fixedArgs: { op: 'list' } },
      },
      {
        label: 'Background Jobs', description: 'What ran, what failed, what is next', icon: 'ListChecks',
        prompt: 'Show me the background jobs: what failed, and what runs next.',
        done: 'Here are the background jobs.',
        run: { tool: 'platform_jobs', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Server Maintenance', description: 'Last weekly run, versions and disk', icon: 'Wrench',
        prompt: 'How did the last weekly server maintenance go? Show versions before and after, disk freed, and anything still open.',
        done: 'Here is the latest server maintenance.',
      },
    ],
  },
  {
    id: 'tech-radar',
    capability: 'workspace.manage',
    name: 'Tech Radar',
    // adminOnly mirrors the server: needsTechRadar = isAdmin && (…) in agent-chat/index.ts.
    description: 'Review a proposed solution against the platform stack and keep the findings: browse the radar, track a new entry, update a finding.',
    icon: 'Radar',
    adminOnly: true,
    tool_ids: ['review_solution', 'track_tech_radar', 'list_tech_radar', 'update_finding'],
    quick_starts: [
      {
        label: 'Browse the radar', description: 'Current tracked findings', icon: 'Radar',
        prompt: 'Show me the tech radar.',
        done: 'I\'ve pulled up what\'s currently on the radar.',
        run: { tool: 'list_tech_radar' },
        // Every field is optional, so this is still one click through — but the `ring`
        // filter (adopt / trial / assess / hold) is now reachable instead of living
        // only in the schema.
        autoFields: true,
      },
      {
        label: 'Review a solution', description: 'Assess it against our stack', icon: 'BadgeCheck',
        prompt: 'Review a solution against our stack.',
        done: 'I\'ve assessed it against our current stack.',
        promptTemplate: 'Review "{{solution}}" against our current stack and tell me if we should adopt it.',
        run: { tool: 'review_solution', argMap: { solution: 'title' } },
        form: [
          { key: 'solution', label: 'Solution / Library', kind: 'text', required: true, placeholder: 'Drizzle ORM' },
          { key: 'current_approach', label: 'How we do it today', kind: 'textarea', placeholder: 'Supabase JS client + hand-written SQL in edge functions' },
          { key: 'constraints', label: 'Constraints to Respect', kind: 'text', placeholder: 'Must run on Deno; no new paid services' },
        ],
      },
      {
        label: 'Track an entry', description: 'Add something to the radar', icon: 'Plus',
        prompt: 'Track something on the tech radar.',
        done: 'I\'ve added it to the tech radar.',
        promptTemplate: 'Track "{{solution}}" on the tech radar.',
        // `action` is REQUIRED on track_tech_radar — without the fixedArg this call
        // failed zod validation every single time it was clicked.
        run: {
          tool: 'track_tech_radar',
          fixedArgs: { action: 'create' },
          argMap: { solution: 'title' },
          coerce: { review_interval_hours: 'number' },
        },
        form: [
          { key: 'solution', label: 'Solution / Library', kind: 'text', required: true, placeholder: 'Drizzle ORM' },
          { key: 'component', label: 'Area it affects', kind: 'text', placeholder: 'ocr, image-embeddings' },
          { key: 'review_interval_hours', label: 'Review Cadence (Hours)', kind: 'number', default: '168', help: '24 = daily, 168 = weekly, 720 = monthly' },
        ],
      },
    ],
  },
  {
    id: 'construction',
    capability: 'projects.use',
    name: 'Construction',
    description: 'The contractor money chain: cost report, payment applications and retention, the variation register, where each tender package has got to, and what the drawings say.',
    icon: 'HardHat',
    moduleSlug: 'projects',
    tool_ids: ['project_cvr', 'project_applications', 'list_variations', 'tender_status', 'tender_bid_analysis', 'drawing_takeoff'],
    quick_starts: [
      {
        label: 'How is this job doing?', description: 'Value against cost, by cost code', icon: 'Scale',
        prompt: 'Show me the cost report for this project.',
        done: 'Here is where that job stands.',
        promptTemplate: 'Show me the cost value reconciliation for the project "{{project_name}}".',
        run: { tool: 'project_cvr' },
        autoFields: true,
      },
      {
        label: 'What are we owed?', description: 'Applications, certifications and retention', icon: 'Receipt',
        prompt: 'What are we owed on this project?',
        done: 'That is what is outstanding.',
        promptTemplate: 'Show the payment applications and retention for the project "{{project_name}}".',
        run: { tool: 'project_applications' },
        autoFields: true,
      },
      {
        label: 'Variations Not Agreed', description: 'Changes still waiting on a decision', icon: 'GitPullRequestArrow',
        prompt: 'Which variations have not been agreed yet?',
        done: 'Those are the ones still open.',
        promptTemplate: 'List the undecided variations on the project "{{project_name}}".',
        run: { tool: 'list_variations', fixedArgs: { only_undecided: true } },
        autoFields: true,
      },
      {
        label: 'Where are the tenders?', description: 'Who has been asked, who has replied', icon: 'Gavel',
        prompt: 'Where have the tender packages got to?',
        done: 'Here is where each package stands.',
        promptTemplate: 'Show the tender packages on the project "{{project_name}}".',
        run: { tool: 'tender_status' },
        autoFields: true,
      },
      {
        label: 'Is the cheapest bid cheapest?', description: 'Comparable totals and what to query',
        icon: 'Scale',
        prompt: 'Compare the bids on this project.',
        done: 'Here is how the bids actually compare.',
        promptTemplate: 'Compare the tender bids on the project "{{project_name}}".',
        run: { tool: 'tender_bid_analysis' },
        autoFields: true,
      },
      {
        label: 'What should worry me?', description: 'The warnings the platform derives on this job', icon: 'AlertTriangle',
        prompt: 'What should I worry about on this project?',
        done: 'That is what the platform flags on this job.',
        promptTemplate: 'Show the early warnings for the project "{{project_name}}".',
        run: { tool: 'project_cvr', fixedArgs: { view: 'early_warning' } },
        autoFields: true,
      },
      {
        label: 'What do the drawings say?', description: 'Doors, windows, rooms and walls taken off the PDFs', icon: 'FileSearch',
        prompt: 'What quantities have we taken off the drawings on this project?',
        done: 'That is what the drawings say so far.',
        promptTemplate: 'Show the drawing takeoff for the project "{{project_name}}".',
        run: { tool: 'drawing_takeoff', fixedArgs: { action: 'status' } },
        autoFields: true,
      },
    ],
  },
  {
    id: 'projects',
    capability: 'projects.use',
    name: 'Projects',
    description: 'Organize work into projects + tasks. Create, browse, add tasks, and spec purchase items (doors/windows) straight from chat.',
    icon: 'FolderKanban',
    tool_ids: [
      'create_project', 'list_my_projects', 'find_project', 'add_task',
      'add_purchase_item', 'generate_purchase_sheet',
    ],
    quick_starts: [
      {
        label: 'New project', description: 'Create a project', icon: 'Plus',
        prompt: 'Create a new project.',
        done: 'I\'ve created that project.',
        promptTemplate: 'Create a project called "{{name}}".',
        run: { tool: 'create_project' },
        autoFields: true,
        form: [
          { key: 'name', label: 'Project Name', kind: 'text', required: true, placeholder: 'Athens loft renovation' },
          { key: 'description', label: 'Description', kind: 'textarea', placeholder: 'Optional summary' },
        ],
      },
      {
        label: 'My Projects', description: 'List your projects', icon: 'ListChecks',
        prompt: 'List my projects.',
        done: 'I\'ve pulled up your projects.',
        run: { tool: 'list_my_projects' },
      },
      {
        label: 'Find a project', description: 'Look up a project by name', icon: 'Search',
        prompt: 'Find a project.',
        done: 'I\'ve found that project.',
        promptTemplate: 'Find the "{{query}}" project.',
        run: { tool: 'find_project' },
        form: [
          { key: 'query', label: 'Project Name', kind: 'text', required: true, placeholder: 'Athens loft renovation' },
        ],
      },
      {
        // autoFields: the form is the tool's own schema, so `visibility`
        // (internal | client_visible) shows up as a select without being mirrored
        // here — and stays right if the enum ever gains a third value.
        label: 'Add a task', description: 'Add a task to a project', icon: 'ListPlus',
        prompt: 'Add a task to one of my projects.',
        done: 'I\'ve added that task to the project.',
        run: { tool: 'add_task' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', placeholder: 'Athens loft renovation', kind: 'text', required: true },
          { key: 'title', label: 'Task', placeholder: 'Order the oak flooring', kind: 'text', required: true },
        ],
      },
      {
        label: 'Purchase Sheet', description: 'PDF of the doors/windows spec', icon: 'FileText',
        prompt: 'Generate the purchase sheet for one of my projects.',
        done: 'I\'ve generated the purchase sheet.',
        run: { tool: 'generate_purchase_sheet' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', placeholder: 'Athens loft renovation', kind: 'text', required: true },
        ],
      },
    ],
  },
  {
    id: 'project-assessment',
    capability: 'projects.use',
    name: 'AI Assessment',
    description: 'Ask whether a project is on track and what to do first. The signals — budget, margin, overdue tasks, unbilled quotes, open snags, client requests — are derived in SQL; the AI reads them and writes the verdict and the plan. Running one costs credits; reading the last one and turning an action into a task do not.',
    icon: 'Gauge',
    moduleSlug: 'project-assessment',
    tool_ids: [
      'assess_project', 'get_project_assessment', 'list_assessment_actions', 'apply_assessment_action',
    ],
    quick_starts: [
      {
        // The only paid one in this cluster, and the copy says so — a quick-start that spends
        // credits without saying it is the shape people learn to distrust.
        label: 'Assess a project', description: 'Full review — costs credits', icon: 'Gauge',
        prompt: 'Assess one of my projects.',
        done: "I've assessed that project.",
        run: { tool: 'assess_project' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', placeholder: 'Athens loft renovation', kind: 'text', required: true },
        ],
      },
      {
        label: 'Last Assessment', description: 'Read the most recent report', icon: 'FileSearch',
        prompt: 'Show the latest assessment for one of my projects.',
        done: 'Here is the latest assessment.',
        run: { tool: 'get_project_assessment' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', placeholder: 'Athens loft renovation', kind: 'text', required: true },
        ],
      },
      {
        // autoFields: `state` is a z.enum on the tool, so the select derives from the manifest
        // rather than being mirrored here — which is how two of these ended up offering values
        // no enum accepted.
        label: 'What needs doing', description: 'Open actions across every project', icon: 'ListChecks',
        prompt: 'What do my project assessments say still needs doing?',
        done: 'Here is what is still open.',
        run: { tool: 'list_assessment_actions' },
        autoFields: true,
      },
    ],
  },
  {
    id: 'finance-assessment',
    capability: 'finance.manage',
    name: 'AI Assessment — Finance',
    description: 'Ask whether the books are healthy and what to fix first. The signals — margin, what you are owed and owe, unbilled work, fiscal transmissions, unmatched bank lines, debtors — are derived in SQL; the AI reads them and writes the verdict and the plan. Running one costs credits; reading the last one does not.',
    icon: 'Gauge',
    moduleSlug: 'finance-assessment',
    tool_ids: [
      'assess_finance', 'get_finance_assessment', 'list_assessment_actions', 'apply_assessment_action',
    ],
    quick_starts: [
      {
        // The only paid one in this cluster, and the copy says so — a quick-start that spends
        // credits without saying it is the shape people learn to distrust.
        label: 'Assess the books', description: 'Full review — costs credits', icon: 'Gauge',
        prompt: 'Assess our finances and tell me what to fix first.',
        done: "I've assessed the books.",
        run: { tool: 'assess_finance' },
      },
      {
        label: 'Last Finance Review', description: 'Read the most recent report', icon: 'FileSearch',
        prompt: 'Show the latest finance assessment.',
        done: 'Here is the latest finance assessment.',
        run: { tool: 'get_finance_assessment' },
      },
    ],
  },
  {
    id: 'real-estate-assessment',
    capability: 'realestate.view',
    name: 'AI Assessment — Real Estate',
    description: 'Ask why a listing is not moving. The signals — photos, description, energy class, price against its own history, days on market, unanswered enquiries, tenancy and listing expiries, maintenance — are derived in SQL; the AI reads them and writes the verdict and the plan. Running one costs credits; reading the last one does not.',
    icon: 'Gauge',
    moduleSlug: 'real-estate-assessment',
    tool_ids: [
      'assess_property', 'get_property_assessment', 'list_assessment_actions', 'apply_assessment_action',
    ],
    quick_starts: [
      {
        label: 'Assess a listing', description: 'Full review — costs credits', icon: 'Gauge',
        prompt: 'Assess one of my property listings.',
        done: "I've assessed that listing.",
        run: { tool: 'assess_property' },
        autoFields: true,
        form: [
          { key: 'property_query', label: 'Property', placeholder: 'Kavouri villa, or REF-104', kind: 'text', required: true },
        ],
      },
      {
        label: 'Last Listing Review', description: 'Read the most recent report', icon: 'FileSearch',
        prompt: 'Show the latest assessment for one of my listings.',
        done: 'Here is the latest assessment.',
        run: { tool: 'get_property_assessment' },
        autoFields: true,
        form: [
          { key: 'property_query', label: 'Property', placeholder: 'Kavouri villa, or REF-104', kind: 'text', required: true },
        ],
      },
    ],
  },
  {
    id: 'quotes',
    capability: 'quotes.use',
    name: 'Quotes',
    description: 'Build client quotes from chat: add catalog or custom products (e.g. 75 sqm at €34/sqm), auto-price + VAT, generate the branded PDF, and open it on the canvas. Saved to the Quotes module. When the catalogue cannot price something, record it as an unpriced request instead of guessing.',
    icon: 'FileText',
    // `quotes` is `is_addon = true, price_tier = pro` in public.modules and this cluster declared
    // no slug at all — so the picker's module filter never applied and quote-tools asked nobody.
    // The guard could not see it either: toolModuleGates builds its checklist FROM the declared
    // slugs, so a missing one removes the tool from what is checked instead of failing.
    moduleSlug: 'quotes',
    tool_ids: ['create_quote', 'generate_quote_pdf', 'list_my_quotes', 'raise_quote_request', 'convert_quote_to_order', 'quote_road_freight', 'add_quote_amendment'],
    quick_starts: [
      {
        label: 'New quote', description: 'Create a quote from products', icon: 'Plus',
        prompt: 'Create a quote.',
        done: 'I\'ve created that quote.',
        promptTemplate: 'Create a quote named "{{name}}" with these items: {{items}}',
        run: { tool: 'create_quote' },
        form: [
          { key: 'name', label: 'Quote Name', kind: 'text', placeholder: 'Living room — tiles' },
          { key: 'items', label: 'Items (name, qty, unit, price)', kind: 'textarea', required: true, placeholder: 'Tagina, 75 sqm, €34/sqm\nKeros, 18 sqm, €15/sqm' },
        ],
      },
      {
        label: 'My Quotes', description: 'List recent quotes', icon: 'ListChecks',
        prompt: 'Show my recent quotes.',
        done: 'I\'ve pulled up your recent quotes.',
        run: { tool: 'list_my_quotes' },
      },
      {
        // Prompt-only on purpose: the spec is a record, and record-shaped params are never asked
        // for in a form. The agent builds it from the conversation, which is where the spec lives.
        label: 'Log a request', description: 'Capture something we cannot price yet', icon: 'Inbox',
        prompt: 'A customer wants something we do not stock. Ask me what they asked for and who they are, then raise a quote request for it — no price.',
      },
    ],
  },
  {
    id: 'presentation-sheets',
    capability: ['moodboards.use', 'projects.use', 'quotes.use'],
    name: 'Presentation Sheets',
    description: 'A3 client-ready moodboard sheets: material board / color palette / lighting plan / annotated render / FF&E / full deck.',
    icon: 'LayoutTemplate',
    tool_ids: ['generate_presentation_sheet', 'manage_client_view', 'save_to_moodboard'],
    quick_starts: [
      // Each opens the guided SheetWizardModal (pick moodboard → inputs → generate)
      // with the type pre-selected. The "New sheet" entry opens it at the type picker.
      { label: 'New sheet', description: 'Pick any sheet type → guided build', prompt: 'Create a presentation sheet for one of my moodboards.', icon: 'Plus', opensSheetWizard: '' },
      { label: 'Material Board', description: 'Pick products → A3 PDF', prompt: 'Build a material board sheet.', icon: 'Grid3x3', opensSheetWizard: 'material_board' },
      { label: 'Color Palette', description: 'Auto-extract colors from a moodboard', prompt: 'Generate a color palette sheet.', icon: 'Palette', opensSheetWizard: 'color_palette' },
      { label: 'Full Deck', description: 'Multi-page presentation deck', prompt: 'Build a multi-page Full Deck.', icon: 'LayoutTemplate', opensSheetWizard: 'full_deck' },
    ],
  },
  {
    id: 'generation',
    capability: ['moodboards.use', 'projects.use', 'quotes.use', 'marketing.seo', 'realestate.listings.manage'],
    name: 'Interior Design',
    description: 'Design a room, test a material on your photo, stage, re-light, render a floor plan — each is a guided process, not a blank prompt.',
    icon: 'Sparkles',
    tool_ids: [
      'generate_3d', 'apply_lighting_preset', 'generate_video',
      // Both drive quick-starts in this cluster already (the gemini-edit canvas and
      // the staging wizard) — they were simply never listed, so the picker undercounted
      // the kit and load_toolkit could not bind them.
      'generate_gemini', 'virtual_staging',
      // "Check the status and progress of a 3D generation job" — the read half of everything
      // above, and it belonged to no cluster and no agent, so it was unreachable. A generation
      // kit that can start a job and cannot say whether it finished is half a kit.
      'check_generation_status',
      // Deterministic surface preview — exact product, exact format, drawn in the browser (#447).
      'visualize_on_surface',
      'manage_scenes', 'scene_library',
    ],
    quick_starts: [
      { label: 'Editable 3D From a Plan', description: 'Attach a floor plan; get a 3D room you can rearrange and render', prompt: 'Turn the floor plan I attached into an editable 3D room.', icon: 'Grid3x3' },
      { label: 'Editable 3D From a Photo', description: 'Attach a room photo or render; move, recolour and swap its furniture', prompt: 'Turn the room photo I attached into an editable 3D room I can rearrange and render.', icon: 'ImageIcon' },
      {
        label: 'My 3D Rooms', description: '3D rooms in this workspace', icon: 'Layers',
        prompt: 'Show my 3D rooms.',
        done: 'Here are your 3D rooms.',
        run: { tool: 'manage_scenes', fixedArgs: { action: 'list' } },
      },
      { label: '2D Floor Plan', description: 'Open a 3D room as a 2D plan: walls, doors, windows, rooms with areas, furniture, scale, legend, PDF', prompt: 'Open my latest 3D room as a 2D floor plan.', icon: 'Grid3x3' },
      { label: 'Walk Through a Room', description: 'Walk a 3D room at eye height, room to room', prompt: 'Open my latest 3D room in walk mode.', icon: 'Compass' },
      { label: 'Photograph the Rooms', description: 'One Photo Mode picture of every room of a 3D room, free', prompt: 'Photograph the rooms of my latest 3D room.', icon: 'Sparkles' },
      { label: 'Make an Object 3D', description: 'Turn a sofa, bed or lamp in a 3D room into a photo-real model', prompt: 'In my latest 3D room, make the sofa 3D.', icon: 'Package' },
      {
        label: 'Add Styling Props', description: 'A plant, vase, books, cushions, fruit bowl or coffee machine from the free library, in a room or on a piece', icon: 'Sparkles',
        prompt: 'Add styling props to my latest 3D room.',
        done: 'Added from the free library.',
        run: { tool: 'scene_library', fixedArgs: { action: 'add_prop' } },
        autoFields: true,
      },
      { label: 'Find Something Similar', description: 'A piece your catalogue does not have: pick a photo of one like it, and it is made 3D in your colours', prompt: 'In my latest 3D room, find something similar for the piece I name and make it 3D in the colours of the room.', icon: 'Search' },
      { label: 'Let the Client Choose a Finish', description: 'Offer a material or colour the client can try in the walkthrough, with its price difference', prompt: 'In my latest 3D room, offer the client another colour. Ask me which piece or surface, which product and colour, and the price difference.', icon: 'Palette' },
      { label: 'Let the Client Choose a Layout', description: 'Save how a room is arranged now as a layout the client can try in the walkthrough', prompt: 'In my latest 3D room, offer the client the living room layout as it is arranged now. Ask me what to call it and whether it changes the price.', icon: 'LayoutTemplate' },
      { label: 'What the Client Chose', description: 'The options you offered, what the client sent back, and accepting it into the room', prompt: 'In my latest 3D room, show the choices I offered and what the client chose.', icon: 'ListChecks' },
      { label: 'Put the Choices on the Quote', description: 'The 3D room and what the client chose, on the draft quote of the project', prompt: 'Put my latest 3D room, with what the client chose, on the quote of its project and list the lines.', icon: 'FileText' },
      { label: 'Share the Walkthrough', description: 'Put the 3D walkthrough on the project client view and email its link', prompt: 'Share the walkthrough of my latest 3D room with my client. Ask me for their email.', icon: 'Send' },
      { label: 'Finish a Room Surface', description: 'Lay a tile, wood or paint on a floor, the walls or a ceiling of a 3D room', prompt: 'In my latest 3D room, lay Amonito on the living room floor.', icon: 'Palette' },
      { label: 'Electrical and Plumbing', description: 'Labelled drawings for the electrician and plumber of a kitchen, with their checks', prompt: 'Make the electrical and plumbing drawings of the kitchen in my latest 3D room and tell me which checks fail.', icon: 'FileText' },
      { label: 'Price the Kitchen', description: 'Turn the kitchen in a 3D room into a priced plan you can quote', prompt: 'Price the kitchen in my latest 3D room.', icon: 'Calculator' },
      { label: 'Change an Object Material', description: 'A new fabric, colour or finish for one part of a sofa, kitchen, table or bed', prompt: 'In my latest 3D room, make the sofa upholstery dark green and the legs black.', icon: 'Palette' },
      { label: 'Storeys and Stairs', description: 'Add a floor on top, stairs up to it, and see the area of every storey', prompt: 'In my latest 3D room, add a first floor with straight stairs up to it and tell me the area of each storey.', icon: 'Layers' },
      { label: 'Roof and Outside Walls', description: 'A gable, hip, mono-pitch or flat roof and one finish on every outside wall, with the m² of each', prompt: 'In my latest 3D room, put a 30° clay tile gable roof on the house, render the outside walls off-white and show it from outside.', icon: 'Home' },
      { label: 'Garden Around the House', description: 'The plot, a terrace, a lawn, a pool and a fence with a gate, at real size', prompt: 'In my latest 3D room, draw a plot 6 m round the house, add a 3 m terrace at the front and a lawn at the back, and run a fence with a gate round the plot.', icon: 'Trees' },
      { label: 'Plant a Tree', description: 'A real 3D tree, shrub or potted plant from the plant library (olive, cypress, palm, plane, lemon, oleander, lavender…), placed in the garden', prompt: 'In my latest 3D room, plant an olive tree on the lawn and two lavender bushes by the terrace.', icon: 'Trees' },
      { label: 'Bill of Materials and Quote', description: 'Measure every finish and placed product in a 3D room, then put it all on a quote', prompt: 'List the bill of materials of my latest 3D room, then add it to a draft quote.', icon: 'FileText' },
      { label: 'Place a Product in My Room', description: 'Stand a catalogue product in a 3D room at its real size, with its own 3D model', prompt: 'Place the product I name in my latest 3D room, in the living room, at its real size.', icon: 'Package' },
      { label: 'Render the House From Outside', description: 'A photoreal picture of the whole house with its roof, outside walls and garden', prompt: 'Render my latest 3D room from outside, roof and garden included, in a warm Mediterranean style.', icon: 'Home' },
      { label: 'A Whole House From Its Plans', description: 'Every storey, the stairs, the roof and the garden read from the plan pages at once', prompt: 'Read the plans I attached into one 3D house: one storey per page, ground floor first, and the site plan for the garden.', icon: 'Layers' },
      {
        // A DIRECT run: no model turn, no credits. autoFields adds the pattern select, the joint
        // width and colour and the rotation from the tool's own schema.
        label: 'See it on a surface',
        description: 'A product tiled on a library room at its real size — no credits',
        icon: 'Grid3x3',
        prompt: 'Show me Calacatta 60x60 tiled on the kitchen floor at its real size.',
        done: 'Drawn in your browser from the product\'s real face and recorded format. Change the pattern or the joint on the card, or open the visualizer.',
        promptTemplate: 'Show me {{productName}} tiled on the {{sceneName}} {{surfaceKey}} at its real size.',
        run: { tool: 'visualize_on_surface', argMap: { productName: 'productName', sceneName: 'sceneName', surfaceKey: 'surfaceKey' } },
        autoFields: true,
        form: [
          { key: 'productName', label: 'Product', kind: 'text', required: true, placeholder: 'e.g. Calacatta 60x60' },
          { key: 'sceneName', label: 'Room', kind: 'text', placeholder: 'kitchen, bathroom, living, bedroom, dining, hallway' },
          { key: 'surfaceKey', label: 'Surface', kind: 'text', placeholder: 'floor (default)' },
        ],
      },
      // Every image-required interior flow captures its inputs (photo first, then
      // the creative choices) step-by-step in ToolkitFormModal, then auto-sends
      // ONE complete generation message — the same collect-then-send rail the
      // other toolkits use, never a bare prompt that asks for the photo in chat.
      {
        label: 'Test on a room',
        description: 'Apply a material — a photo of it, or a description — onto a photo of your room',
        icon: 'ImageIcon',
        imageRequired: true,
        prompt: 'Apply the chosen material/finish onto the chosen surface in my room photo, keeping everything else in place.',
        promptTemplate: 'Apply {{material}} onto the {{surface}} in this room photo. Keep the layout, furniture, lighting and everything else exactly in place — change only the {{surface}} finish. {{notes}}',
        // The material photo rides FIRST: attachment 0 is the reference slot and attachment 1 the
        // room (`resolveImageSlots`), so with a swatch the edit copies THAT material as pixels.
        generation: { imageKeys: ['swatch', 'photo'], mode: 'image-edit' },
        form: [
          { key: 'swatch', label: 'Material Photo (optional)', kind: 'image', required: false, help: 'A photo of the tile, stone or finish itself. With one, the model reproduces that exact material; without, it works from your description.' },
          { key: 'photo', label: 'Your Room Photo', kind: 'image', required: true, help: 'Upload a photo of the room you want to restyle.' },
          { key: 'material', label: 'Material / Finish to Apply', kind: 'text', required: true, placeholder: 'e.g. warm oak herringbone, Carrara marble, matte charcoal microcement' },
          { key: 'surface', label: 'Apply to', kind: 'select', default: 'floor', options: [
            { value: 'floor', label: 'Floor' },
            { value: 'wall', label: 'Wall' },
            { value: 'feature wall', label: 'Feature Wall' },
            { value: 'ceiling', label: 'Ceiling' },
            { value: 'countertop', label: 'Countertop' },
          ] },
          { key: 'notes', label: 'Anything to Preserve or Emphasize? (optional)', kind: 'textarea', placeholder: 'e.g. keep the rug and the pendant light' },
        ],
      },
      {
        // Targeted edit — captures the photo, then opens the gemini-edit builder
        // (categories: change floor / walls / lighting / objects / region edit).
        label: 'Edit a photo',
        description: 'Make a targeted change to a room photo — floor, walls, lighting, objects',
        icon: 'Pencil',
        imageRequired: true,
        prompt: 'Make a targeted edit to this room photo.',
        promptTemplate: 'Make a targeted edit to this room photo.',
        generation: { imageKeys: ['photo'], opensModal: 'gemini-edit' },
        form: [
          { key: 'photo', label: 'Room Photo', kind: 'image', required: true, help: 'Upload the photo you want to edit.' },
        ],
      },
      {
        // From-scratch design needs no photo and already opens a guided multi-step
        // modal — left on its own rail.
        label: 'Design a room',
        description: 'Generate a room from scratch — pick room, style, and details',
        icon: 'Sparkles',
        opensModal: 'new-design',
        prompt: 'Design a modern living room from scratch with warm minimal styling.',
      },
      {
        // The inverse of every other entry here, and the one that unblocks them: staging and
        // redesign both want a bare room, while the photo an agent or a customer actually
        // has is furnished. Without this the only route between the two was painting a mask
        // over every object by hand in RegionEditCanvas.
        label: 'Empty a room',
        description: 'Remove all furniture and decor from a room photo, keeping the architecture',
        icon: 'Eraser',
        imageRequired: true,
        prompt: 'Remove all the furniture and decor from this room photo.',
        promptTemplate: 'Remove every movable item from this room photo — furniture, rugs, art, lamps, plants, and personal clutter — and leave the architecture exactly as it is. Keep in place: {{keep}}',
        generation: { imageKeys: ['photo'], mode: 'unstage' },
        form: [
          { key: 'photo', label: 'Room Photo', kind: 'image', required: true, help: 'Upload the furnished room you want emptied.' },
          { key: 'keep', label: 'Anything that should stay? (optional)', kind: 'textarea', placeholder: 'e.g. the built-in wardrobe, the curtains, the ceiling pendant' },
        ],
      },
      {
        label: 'Stage a room',
        description: 'Furnish an empty room photo with furniture and decor',
        icon: 'LayoutTemplate',
        imageRequired: true,
        prompt: 'Stage this empty room with furniture and decor.',
        promptTemplate: 'Stage this empty room photo with furniture and decor.',
        // Photo captured here, then the staging wizard collects style + furniture.
        generation: { imageKeys: ['photo'], opensModal: 'virtual-staging' },
        form: [
          { key: 'photo', label: 'Empty Room Photo', kind: 'image', required: true, help: 'Upload a photo of the empty room to furnish. If yours is furnished, run "Empty a room" first.' },
        ],
      },
      {
        label: 'Redesign from a Photo',
        description: 'Change the style, materials, or finishes on an existing room photo',
        icon: 'Sparkles',
        imageRequired: true,
        prompt: 'Redesign this room while keeping the layout.',
        promptTemplate: 'Redesign this room in a {{style}} style — update the materials and finishes while keeping the exact layout and architecture. {{notes}}',
        generation: { imageKeys: ['photo'], mode: 'redesign' },
        form: [
          { key: 'photo', label: 'Room Photo', kind: 'image', required: true },
          { key: 'style', label: 'Target Style', kind: 'text', required: true, placeholder: 'e.g. warm minimal, Mediterranean, Scandinavian' },
          { key: 'notes', label: 'Notes (optional)', kind: 'textarea', placeholder: 'e.g. keep the flooring, warmer tones, more plants' },
        ],
      },
      {
        label: 'Re-light a room',
        description: 'Re-render an attached room photo under a different lighting mood',
        icon: 'Sparkles',
        imageRequired: true,
        prompt: 'Re-light this room.',
        promptTemplate: 'Re-render this room photo under "{{preset}}" lighting, keeping the layout, materials and finishes unchanged.',
        // No forced mode — the interior agent routes to the lighting tool.
        generation: { imageKeys: ['photo'] },
        form: [
          { key: 'photo', label: 'Room Photo', kind: 'image', required: true },
          // Values are apply_lighting_preset's z.enum tokens, NOT prose. They used
          // to be readable labels ("Natural Daylight", "Showroom Spots") that the
          // agent had to map back through the tool description — an unchecked
          // translation layer that would silently rot the day the enum changed.
          // The options-drift guard now holds these to the schema.
          { key: 'preset', label: 'Lighting Mood', kind: 'select', default: 'golden_hour', options: [
            { value: 'golden_hour', label: 'Golden Hour' },
            { value: 'bright_midday', label: 'Bright Midday' },
            { value: 'soft_overcast', label: 'Soft Overcast' },
            { value: 'warm_evening', label: 'Warm Evening' },
            { value: 'night', label: 'Night' },
            { value: 'dramatic_spots', label: 'Dramatic Spots' },
          ] },
        ],
      },
      {
        label: 'Floor Plan → 3D',
        description: 'Turn an attached 2D floor plan into one top-down 3D view of the whole home',
        icon: 'LayoutTemplate',
        imageRequired: true,
        prompt: 'Build a top-down 3D of this whole floor plan.',
        promptTemplate: 'Build ONE top-down 3D cutaway of this entire floor plan, keeping the walls and room layout of the plan, with every room furnished and finished. {{notes}}',
        generation: { imageKeys: ['plan'], mode: 'floor-plan-3d' },
        form: [
          { key: 'plan', label: '2D floor plan', kind: 'image', required: true, help: 'Upload a top-down 2D floor-plan image.' },
          { key: 'notes', label: 'Rooms, style and materials (optional)', kind: 'textarea', placeholder: 'e.g. living room oak floor, kitchen marble worktop, warm minimal' },
        ],
      },
      {
        label: 'Floor Plan → Room View',
        description: 'Render an attached 2D floor plan as an eye-level interior photo of one space',
        icon: 'LayoutTemplate',
        imageRequired: true,
        prompt: 'Render this floor plan as a photorealistic eye-level interior.',
        promptTemplate: 'Render this 2D floor plan as a photorealistic eye-level perspective interior showing how the rooms look from inside, with realistic materials and natural lighting. {{notes}}',
        generation: { imageKeys: ['plan'], mode: 'floor-plan-render' },
        form: [
          { key: 'plan', label: '2D floor plan', kind: 'image', required: true, help: 'Upload a top-down 2D floor-plan image.' },
          { key: 'notes', label: 'Style / Notes (optional)', kind: 'textarea', placeholder: 'e.g. warm minimal, oak floors, large windows' },
        ],
      },
      // ── Product studio ────────────────────────────────────────────────────
      // generate_gemini has served `product-shot`, `product-lifestyle` and
      // `material-texture` since it shipped — each with its own prompt builder in
      // _shared/product-prompt-builder.ts — and NOTHING in the product could reach
      // them. No quick-start, no button anywhere.
      {
        label: 'Product Shot',
        description: 'Render one product on seamless white — a catalog hero image',
        icon: 'Package',
        prompt: 'Render a catalog hero shot of this product on seamless white.',
        promptTemplate: 'Render a catalog hero shot of "{{product}}" on a seamless white background. {{details}}',
        generation: { imageKeys: ['photo'], mode: 'product-shot' },
        form: [
          { key: 'product', label: 'Product Name', kind: 'text', required: true, placeholder: 'e.g. Fenwick oak lounge chair' },
          { key: 'photo', label: 'Product Photo (optional)', kind: 'image', help: 'Upload one if you have it — the product is preserved. Without it the shot is built from the name and details.' },
          { key: 'details', label: 'Materials, finish, dimensions (optional)', kind: 'textarea', placeholder: 'e.g. solid oak frame, boucle upholstery, 78cm wide' },
        ],
      },
      {
        label: 'Product in a Room',
        description: 'Stage a product in a styled room — a lifestyle shot',
        icon: 'Palette',
        prompt: 'Stage this product in a styled room.',
        promptTemplate: 'Stage "{{product}}" in a {{style}} {{roomType}}, photographed as a lifestyle shot. {{details}}',
        generation: { imageKeys: ['photo'], mode: 'product-lifestyle' },
        form: [
          { key: 'product', label: 'Product Name', kind: 'text', required: true, placeholder: 'e.g. Fenwick oak lounge chair' },
          { key: 'photo', label: 'Product Photo (optional)', kind: 'image', help: 'With a photo the product is preserved and only the room is generated around it.' },
          // Keyed `roomType` and valued with generate_gemini's OWN documented vocabulary,
          // not prose. Keying it `room` matched virtual_staging.room — a different tool
          // with a different enum ("Living Room", "Balcony", "Swimming Pool") — and the
          // options-drift guard caught the collision immediately.
          { key: 'roomType', label: 'Room', kind: 'select', default: 'living_room', options: [
            { value: 'living_room', label: 'Living Room' },
            { value: 'bedroom', label: 'Bedroom' },
            { value: 'kitchen', label: 'Kitchen' },
            { value: 'bathroom', label: 'Bathroom' },
            { value: 'dining_room', label: 'Dining Room' },
            { value: 'home_office', label: 'Home Office' },
            { value: 'outdoor', label: 'Outdoor' },
          ] },
          { key: 'style', label: 'Style', kind: 'text', required: true, placeholder: 'e.g. warm minimal, Japandi, Mediterranean' },
          { key: 'details', label: 'Notes (optional)', kind: 'textarea', placeholder: 'e.g. morning light, plants, low camera angle' },
        ],
      },
      {
        label: 'Seamless Texture',
        description: 'Turn a material into a tileable swatch you can apply anywhere',
        icon: 'Grid3x3',
        prompt: 'Create a seamless tileable texture of this material.',
        promptTemplate: 'Create a seamless, tileable texture swatch of "{{material}}". {{details}}',
        generation: { imageKeys: ['photo'], mode: 'material-texture' },
        form: [
          { key: 'material', label: 'Material', kind: 'text', required: true, placeholder: 'e.g. olive green boucle, honed Carrara marble, brushed brass' },
          { key: 'photo', label: 'Swatch Photo (optional)', kind: 'image', help: 'A close-up of the real material, if you have one.' },
          { key: 'details', label: 'Scale / Notes (optional)', kind: 'textarea', placeholder: 'e.g. fine grain, matte, subtle variation' },
        ],
      },
      {
        // generate_video sat in this cluster's tool_ids with NO quick-start at all,
        // so five video types and four models lived only in the schema. Capture
        // the photo, let the interior agent route to the
        // tool with the pipeline's public image URL.
        label: 'Make a video',
        description: 'Animate a room image into a walkthrough, reel, or before/after',
        icon: 'Video',
        imageRequired: true,
        prompt: 'Generate an interior video from this room image.',
        promptTemplate: 'Generate a {{video_type}} video from this room image using the {{model}} model, {{aspect_ratio}}, {{duration_seconds}} seconds long. {{notes}}',
        generation: { imageKeys: ['photo'] },
        form: [
          { key: 'photo', label: 'Room Image', kind: 'image', required: true },
          { key: 'video_type', label: 'Video Type', kind: 'select', default: 'walkthrough', options: [
            { value: 'walkthrough', label: 'Walkthrough — camera moves through the room' },
            { value: 'product_spotlight', label: 'Product spotlight — focus on one material' },
            { value: 'before_after', label: 'Before / After Transition' },
            { value: 'floorplan_flythrough', label: 'Floor-Plan Flythrough' },
            { value: 'social_reel', label: 'Social Reel — 9:16 Short Form' },
          ] },
          // The promptTemplate has always interpolated {{model}} and the form never
          // collected it, so every rendered sentence read "using the  model" and the
          // four models lived only in the schema. Values are generate_video's `model`
          // z.enum — the drift guard resolves this key against it, by matching
          // the offered values.
          { key: 'model', label: 'Model', kind: 'select', default: 'gemini-omni-1.2-flash-1080p', options: [
            { value: 'gemini-omni-1.2-flash-1080p', label: 'Gemini Omni 1080p — 15s with audio, 30 credits' },
            { value: 'kling-v4.0', label: 'Kling 4.0 — 1080p, keeps the room exact, 45 credits' },
            { value: 'wan-3.0-480p', label: 'Wan3.0 480p — 30s with audio, 30 credits' },
            { value: 'wan-3.0-720p', label: 'Wan3.0 720p — 30s with audio, 55 credits' },
            { value: 'wan-3.0-1080p', label: 'Wan3.0 1080p — 30s with audio, 110 credits' },
            { value: 'seedance-2.5-480p', label: 'Seedance 2.5 480p — 30s one-take, 60 credits' },
            { value: 'seedance-2.5-720p', label: 'Seedance 2.5 720p — 30s one-take, 125 credits' },
            { value: 'h3-max-768p', label: 'H3 Max 768p — 15s with audio, 25 credits' },
            { value: 'h3-max-480p', label: 'H3 Max 480p — 15s with audio, 15 credits' },
            { value: 'ray-3.2-720p', label: 'Luma Ray3.2 720p — first-to-last frame, 20 credits' },
            { value: 'ray-3.2-1080p', label: 'Luma Ray3.2 1080p — first-to-last frame, 70 credits' },
          ] },
          { key: 'aspect_ratio', label: 'Aspect Ratio', kind: 'select', default: '16:9', options: [
            { value: '16:9', label: '16:9 — standard' },
            { value: '9:16', label: '9:16 — social reel' },
            { value: '1:1', label: '1:1 — square' },
          ] },
          { key: 'duration_seconds', label: 'Duration (Seconds)', kind: 'number', default: '8', help: '4–30 seconds; clamped to the model ceiling (Kling/Ray 10s, Omni/H3 Max 15s, Wan/Seedance 30s)' },
          { key: 'notes', label: 'Anything to Emphasize? (optional)', kind: 'textarea', placeholder: 'e.g. slow pan across the kitchen island' },
        ],
      },
    ],
  },
  {
    id: 'seo-research',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Research',
    description: 'Your own rankings (rank tracker + Search Console), keyword research, SERP audit, URL audit, intent classification — read-only.',
    icon: 'Search',
    tool_ids: [
      // First-party first: the workspace's own rank tracker + Search Console, and every
      // derived report the Websites dashboard already holds (health, crawl, AI visibility…).
      'seo_my_rankings', 'seo_site_report',
      'seo_research_keyword', 'seo_keyword_difficulty', 'seo_keyword_suggestions',
      'seo_search_intent', 'seo_keyword_overview', 'seo_ai_keyword_volume',
      'seo_serp_audit', 'seo_audit_url', 'seo_score_url', 'seo_historical_serps',
      'seo_gsc_striking_distance', 'seo_opportunities', 'seo_gsc_top_movers', 'seo_serp_content_analysis',
      'seo_keyword_ideas', 'seo_related_keywords', 'seo_search_volume', 'seo_ai_overview',
    ],
    quick_starts: [
      {
        label: 'What should I work on?', description: 'One ranked list: quick wins, refreshes, consolidations, pages to add', icon: 'Layers',
        prompt: 'What should I work on next for our website? Rank the opportunities.',
        done: 'Here is what to work on next, ranked, with the reason for each.',
        promptTemplate: 'What should I work on next for our website? Rank the opportunities.',
        run: { tool: 'seo_opportunities' },
        form: [
          { key: 'website_id', label: 'Website', kind: 'website' },
        ],
      },
      {
        label: 'My Rankings', description: 'What your own site ranks for — rank tracker + Search Console', icon: 'Globe',
        prompt: 'Which keywords does my website rank for right now? Use our own rank tracker and Search Console data.',
        done: 'Here is what your site ranks for, from your own tracker and Search Console.',
        promptTemplate: 'Which keywords does my website rank for right now, over the last {{days}} days? Use our own rank tracker and Search Console data.',
        run: { tool: 'seo_my_rankings', coerce: { days: 'number' } },
        form: [
          { key: 'days', label: 'Look-Back Window (Days)', kind: 'number', default: '28' },
        ],
      },
      {
        // autoFields: the `kind` enum (eleven reports) becomes the select, so the picker offers
        // exactly what the tool accepts and nothing hand-mirrored can drift.
        label: 'Site Report', description: 'Health, crawl, Search Console, AI visibility — your own site, first-party', icon: 'BadgeCheck',
        prompt: 'Give me the health report for our own website.',
        done: 'Here is that report on your own site.',
        promptTemplate: 'Give me the {{kind}} report for our own website.',
        run: { tool: 'seo_site_report' },
        autoFields: true,
      },
      {
        label: 'Queries From Buyers', description: 'Search Console queries from people ready to buy, not tracked yet', icon: 'Search',
        prompt: 'Which Search Console queries come from people ready to buy?',
        done: 'These are the queries you do not track yet, buyers first.',
        run: { tool: 'seo_site_report', fixedArgs: { kind: 'search_queries' } },
      },
      {
        label: 'Research a keyword', description: 'Full SERP + AI Overview snapshot', icon: 'Search',
        prompt: 'Research the keyword "porcelain tile installation" in the UK. Walk me through the SERP findings.',
        done: 'I\'ve captured the SERP and AI Overview for that keyword.',
        promptTemplate: 'Research the keyword "{{keyword}}" in {{country}}. Walk me through the SERP findings.',
        run: { tool: 'seo_research_keyword', argMap: { country: 'country_code' } },
        form: [
          { key: 'keyword', label: 'Keyword', kind: 'text', required: true, placeholder: 'porcelain tile installation' },
          { key: 'country', label: 'Market', kind: 'country_code', default: 'GB' },
          { key: 'website_id', label: 'Website', kind: 'website' },
        ],
      },
      {
        label: 'Audit a URL', description: 'Lighthouse + on-page issues', icon: 'BadgeCheck',
        prompt: 'Audit a public URL.',
        done: 'I\'ve audited that page.',
        promptTemplate: 'Audit this URL: {{url}}',
        run: { tool: 'seo_audit_url' },
        form: [
          { key: 'url', label: 'URL to audit', kind: 'text', required: true, placeholder: 'https://flobali.gr/products/porcelain-12mm' },
        ],
      },
      {
        label: 'Suggest keywords', description: 'Phrase-match expansion with volume', icon: 'ListChecks',
        prompt: 'Expand a seed phrase into 30 keyword suggestions with volume + competition.',
        done: 'I\'ve expanded that seed into keyword suggestions with volume.',
        promptTemplate: 'Expand the seed phrase "{{seed}}" into {{count}} keyword suggestions with volume + competition.',
        run: { tool: 'seo_keyword_suggestions', argMap: { seed: 'keyword', count: 'limit' }, coerce: { limit: 'number' } },
        form: [
          { key: 'seed', label: 'Seed Phrase', kind: 'text', required: true, placeholder: 'travertine sealer' },
          { key: 'count', label: 'How many suggestions?', kind: 'number', default: '30' },
        ],
      },
    ],
  },
  {
    id: 'seo-domain',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Domain Intel',
    description: 'Outside estimates for any domain, best for competitors: snapshot, ranked keywords, keyword gap, traffic estimation.',
    icon: 'Globe',
    tool_ids: [
      'seo_domain_snapshot', 'seo_ranked_keywords', 'seo_domain_competitors',
      'seo_keyword_gap', 'seo_traffic_estimation', 'seo_subdomains',
      'seo_relevant_pages', 'seo_categories_for_domain',
      'seo_historical_rank_overview', 'seo_keywords_for_site', 'seo_domain_intersection',
    ],
    quick_starts: [
      {
        label: 'Snapshot a domain', description: 'Rank, keyword count, traffic, backlinks', icon: 'Globe',
        prompt: 'Give me an SEO snapshot for a domain.',
        done: 'I\'ve taken an SEO snapshot of that domain.',
        promptTemplate: 'Give me an SEO snapshot for {{domain}}.',
        run: { tool: 'seo_domain_snapshot' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
        ],
      },
      {
        label: 'Find content gaps', description: 'Keywords competitor ranks for that we don\'t', icon: 'Search',
        prompt: 'Find SEO keyword gaps between two domains.',
        done: 'I\'ve found the keywords they rank for and you don\'t.',
        promptTemplate: 'Find SEO keyword gaps where {{competitor}} ranks but {{your_domain}} does not.',
        run: { tool: 'seo_keyword_gap', argMap: { competitor: 'competitor_domain' } },
        form: [
          { key: 'your_domain', label: 'Your Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
          { key: 'competitor', label: 'Competitor Domain', kind: 'text', required: true, placeholder: 'carrelagedirect.fr' },
        ],
      },
      {
        label: 'List ranked keywords', description: 'What does a domain rank for', icon: 'ListChecks',
        prompt: 'List every keyword a domain currently ranks for, with positions + traffic share.',
        done: 'I\'ve listed what that domain currently ranks for.',
        promptTemplate: 'List every keyword {{domain}} currently ranks for in {{country}}, with positions + traffic share.',
        run: { tool: 'seo_ranked_keywords', argMap: { country: 'country_code' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
          { key: 'country', label: 'Market', kind: 'country_code', default: 'GR' },
        ],
      },
    ],
  },
  {
    id: 'seo-backlinks',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Backlinks',
    description: 'Backlinks summary, anchor texts, referring domains.',
    icon: 'Link2',
    tool_ids: [
      'seo_backlinks_summary', 'seo_backlinks_anchors', 'seo_referring_domains',
      'seo_backlinks_timeseries', 'seo_backlinks_competitors',
    ],
    quick_starts: [
      {
        label: 'Backlinks Summary', description: 'Total backlinks + referring domains + spam score', icon: 'Link2',
        prompt: 'Pull a backlinks summary for a domain.',
        done: 'I\'ve pulled the backlink profile for that domain.',
        promptTemplate: 'Pull a backlinks summary for {{domain}}.',
        run: { tool: 'seo_backlinks_summary', argMap: { domain: 'target' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
        ],
      },
      {
        label: 'Anchor Texts', description: 'Top anchor patterns', icon: 'Link2',
        prompt: 'List the top anchor texts pointing to a domain.',
        done: 'I\'ve pulled the top anchor texts pointing at that domain.',
        promptTemplate: 'List the top anchor texts pointing to {{domain}}.',
        run: { tool: 'seo_backlinks_anchors', argMap: { domain: 'target' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
        ],
      },
    ],
  },
  {
    id: 'seo-content',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Content & Tech',
    description: 'Sentiment, tech stack, WHOIS, OnPage crawl, LLM mentions.',
    icon: 'FileSearch',
    tool_ids: [
      'seo_content_sentiment', 'seo_domain_technologies', 'seo_domain_whois',
      'seo_site_crawl_start', 'seo_site_crawl_status', 'seo_llm_mentions_search',
      'seo_onpage_issues',
    ],
    quick_starts: [
      {
        label: 'Crawl a site', description: 'OnPage crawl up to 1000 pages', icon: 'FileSearch',
        prompt: 'Kick off a full OnPage crawl for a domain.',
        done: 'I\'ve started the crawl — findings land as it works through the pages.',
        promptTemplate: 'Kick off a full OnPage crawl for {{domain}} (up to {{max_pages}} pages).',
        run: { tool: 'seo_site_crawl_start', argMap: { domain: 'target' }, coerce: { max_pages: 'number' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
          { key: 'max_pages', label: 'Max Pages', kind: 'number', default: '100' },
        ],
      },
      {
        label: 'Tech Stack', description: 'Detect CMS, analytics, frameworks', icon: 'FileSearch',
        prompt: 'Identify the tech stack of a domain.',
        done: 'I\'ve detected what that site is built on.',
        promptTemplate: 'Identify the tech stack of {{domain}}.',
        run: { tool: 'seo_domain_technologies' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
        ],
      },
      {
        label: 'LLM mentions', description: 'What LLMs cite for a keyword', icon: 'Bot',
        prompt: 'Find what pages LLMs cite when answering questions about a keyword.',
        done: 'I\'ve found what the LLMs cite on that topic.',
        promptTemplate: 'Find what pages LLMs cite when answering questions about "{{keyword}}".',
        run: { tool: 'seo_llm_mentions_search' },
        form: [
          { key: 'keyword', label: 'Keyword / Topic', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
  {
    id: 'seo-multi-engine',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Multi-Engine + Niche',
    description: 'YouTube, Local Pack, Google Trends, Amazon, App keywords, Trustpilot, Pinterest, Reddit.',
    icon: 'Layers',
    tool_ids: [
      'seo_youtube_search', 'seo_local_pack', 'seo_google_trends',
      'seo_amazon_asin', 'seo_app_keywords', 'seo_trustpilot_search',
      'seo_pinterest_search', 'seo_reddit_search',
      'seo_google_maps', 'seo_gbp_info', 'seo_presence_plan',
    ],
    quick_starts: [
      {
        label: 'YouTube Search', description: 'Top YouTube videos for a keyword', icon: 'Layers',
        prompt: 'Search YouTube for "porcelain tile installation" — show top videos with view counts.',
        done: 'I\'ve pulled the top YouTube videos for that keyword.',
        promptTemplate: 'Search YouTube for "{{keyword}}" — show the top videos with view counts.',
        run: { tool: 'seo_youtube_search' },
        form: [
          { key: 'keyword', label: 'Keyword', kind: 'text', required: true, placeholder: 'porcelain tile installation' },
        ],
      },
      {
        label: 'Google Trends', description: 'Interest-over-time + regional', icon: 'Layers',
        prompt: 'Run Google Trends for up to 5 keywords.',
        done: 'I\'ve pulled the interest over time and the regional split.',
        promptTemplate: 'Run Google Trends for these keywords: {{keywords}}.',
        run: { tool: 'seo_google_trends', coerce: { keywords: 'lines' } },
        form: [
          { key: 'keywords', label: 'Keywords (up to 5, one per line)', kind: 'tags', required: true, placeholder: 'travertine\nporcelain tile\nterrazzo' },
        ],
      },
      {
        // autoFields surfaces the required `store` enum (google_play | app_store) —
        // the tool was in this cluster with no quick-start, so picking a store was
        // only possible by naming it in chat.
        label: 'App-Store Keywords', description: 'Keywords a mobile app ranks for', icon: 'Layers',
        prompt: 'Which keywords does a mobile app rank for?',
        done: 'I\'ve pulled the keywords that app ranks for.',
        run: { tool: 'seo_app_keywords' },
        autoFields: true,
        form: [
          { key: 'app_id', label: 'App ID', kind: 'text', required: true, placeholder: 'com.example.app  ·  id1234567890', help: 'Package name for Google Play, bundle ID for the App Store.' },
        ],
      },
      {
        label: 'Reddit Threads', description: 'Real user discussion + pain points', icon: 'Layers',
        prompt: 'Find Reddit threads discussing a topic.',
        done: 'I\'ve found the Reddit discussion on that topic.',
        promptTemplate: 'Find Reddit threads discussing "{{topic}}".',
        run: { tool: 'seo_reddit_search', argMap: { topic: 'keyword' } },
        form: [
          { key: 'topic', label: 'Topic', kind: 'text', required: true, placeholder: 'best porcelain tile installer' },
        ],
      },
    ],
  },
  {
    id: 'seo-composite',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Composite Audits',
    description: 'Full site review + brand-search audit (multi-section bundles).',
    icon: 'BadgeCheck',
    tool_ids: ['seo_site_review', 'seo_brand_search_audit'],
    quick_starts: [
      {
        label: 'Full Site Review', description: 'Rank + keywords + competitors + backlinks in one call', icon: 'BadgeCheck',
        prompt: 'Run a full site review of a domain.',
        done: 'I\'ve run the full site review.',
        promptTemplate: 'Run a full site review of {{domain}}.',
        run: { tool: 'seo_site_review' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'flobali.gr' },
        ],
      },
      {
        label: 'Brand SERP Audit', description: 'Knowledge Panel + AI Overview brand mention', icon: 'BadgeCheck',
        prompt: 'Run a brand-search audit for a brand.',
        done: 'I\'ve audited how that brand shows up in search.',
        promptTemplate: 'Run a brand-search audit for "{{brand}}".',
        run: { tool: 'seo_brand_search_audit', argMap: { brand: 'brand_name' } },
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Flobali' },
        ],
      },
    ],
  },
  {
    id: 'seo-pages',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Page Review',
    description: 'Review the pages of your own site one at a time: facts, Search Console queries, on-page audit and copy-ready proposals that the crawl verifies.',
    icon: 'FileSearch',
    tool_ids: ['seo_page_review', 'seo_audit_url', 'seo_score_url'],
    quick_starts: [
      {
        label: 'Review a page', description: 'Proposed title, description, H1, gaps and links', icon: 'FileSearch',
        prompt: 'Review one page of my website and propose what to change.',
        done: 'I\'ve reviewed the page. The proposals are saved under Website → Site health → Pages.',
        promptTemplate: 'Review the page {{url}} and propose what to change.',
        run: { tool: 'seo_page_review' },
        autoFields: true,
      },
    ],
  },
  {
    // AI-search visibility had no home. `check_llm_visibility` sat in the `mentions`
    // cluster and in none of the nine SEO ones, so somebody doing SEO work never saw
    // the one tool that measures how the brand shows up in AI answers — while three
    // adjacent SEO tools measured pieces of the same question from the other side.
    // This cluster is the question, not the department that owns it. The tools stay
    // in their original clusters too; a toolkit is a view, not ownership.
    id: 'ai-visibility',
    capability: 'marketing.seo',
    name: 'AI Search Visibility',
    description: 'How the brand shows up in AI answers: LLM probes across four models, Google AI Overview presence, what LLMs cite for a keyword, and AI-search keyword volume.',
    icon: 'Bot',
    tool_ids: [
      'check_llm_visibility', 'seo_brand_search_audit',
      'seo_llm_mentions_search', 'seo_ai_keyword_volume', 'propose_brand_change',
    ],
    quick_starts: [
      {
        label: 'Propose a brand change',
        description: 'Suggest an edit to positioning or voice; an admin approves it',
        icon: 'Bot',
        prompt: 'I want to propose a change to our brand profile.',
        done: 'Your proposal is saved. Nothing changes until a workspace admin approves it in the brand profile.',
        promptTemplate: 'Propose this change to our brand profile: {{value}}',
        run: { tool: 'propose_brand_change' },
        autoFields: true,
      },
      {
        label: 'Where do AI answers put us?',
        description: 'Share of voice, rank and sentiment across four answer engines',
        icon: 'Bot',
        prompt: 'Show me the LLM visibility snapshot for one of my tracked brands, including how it has moved since the last probe.',
        promptTemplate: 'Show me the LLM visibility snapshot for "{{subject}}", including how it has moved since the last probe.',
        form: [
          { key: 'subject', label: 'Tracked Brand / Subject', kind: 'text', required: true, placeholder: 'Flobali' },
        ],
      },
      {
        label: 'Are we in the AI Overview?',
        description: 'Knowledge Panel + Google AI Overview brand mention',
        icon: 'BadgeCheck',
        prompt: 'Run a brand-search audit and tell me whether the brand appears in the Google AI Overview.',
        promptTemplate: 'Run a brand-search audit for "{{brand}}" and tell me whether it appears in the Google AI Overview and its cited references.',
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Flobali' },
        ],
      },
      {
        label: 'Who do LLMs cite instead?',
        description: 'The pages answer engines reach for on a topic',
        icon: 'Search',
        prompt: 'Find which pages LLMs cite when answering questions about a topic, so I can see who is winning the citations.',
        promptTemplate: 'Find which pages LLMs cite when answering questions about "{{keyword}}", so I can see who is winning the citations.',
        form: [
          { key: 'keyword', label: 'Keyword / Topic', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
  {
    id: 'seo-article',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Article Pipeline',
    description: 'Research → read our pages on the topic → plan → write → editor review → analysis report.',
    icon: 'Newspaper',
    tool_ids: [
      'create_seo_article', 'seo_keyword_research', 'seo_content_analyzer',
    ],
    quick_starts: [
      {
        label: 'Generate full article',
        description: 'Research, read our pages on the topic, plan, write, editor review, then an analysis report',
        prompt: 'Generate a complete SEO article.',
        icon: 'Newspaper',
        promptTemplate: 'Call create_seo_article ONCE, and no other SEO tool, to generate a complete SEO article targeting the keyword "{{keyword}}" (website_id: {{website_id}}; market ISO code: {{country}} — if blank, leave language_code and location_code unset so the business\'s own market is used). Pass each text below verbatim as the create_seo_article param of the same name; omit any that is empty.\n\nwriter_notes:\n{{writer_notes}}\n\nmust_cover:\n{{must_cover}}\n\nlink_pages:\n{{link_pages}}',
        form: [
          { key: 'keyword', label: 'Target Keyword', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
          { key: 'country', label: 'Target market (blank = your business country)', kind: 'country_code' },
          { key: 'website_id', label: 'Website', kind: 'website' },
          { key: 'writer_notes', label: 'Angle / Notes for the Writer', kind: 'textarea' },
          { key: 'must_cover', label: 'Must Cover', kind: 'textarea', help: 'One point per line.' },
          { key: 'link_pages', label: 'Pages of Ours to Link (URLs)', kind: 'textarea', help: 'One URL per line.' },
        ],
      },
      {
        label: 'Just Research', description: 'Stop at research stage', icon: 'Search',
        prompt: 'Run only Stage 1 (keyword research).',
        done: 'I\'ve finished the keyword research stage and stopped there.',
        promptTemplate: 'Run only Stage 1 (keyword research) for the seed keyword "{{keyword}}".',
        // `topic` AND `target_keyword` are both required. Mapping the one seed field
        // to `topic` left target_keyword unset, so the call never validated.
        run: { tool: 'seo_keyword_research', argMap: { keyword: 'target_keyword' } },
        form: [
          { key: 'topic', label: 'Topic / Niche', kind: 'text', required: true, placeholder: 'sustainable building materials' },
          { key: 'keyword', label: 'Seed Keyword', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
  {
    id: 'b2b',
    capability: 'workspace.manage',
    name: 'B2B Research',
    description: 'Company search (manufacturers, distributors, importers, stock traders, retailers, installers), website scrape, official-registry lookup, company enrichment, contact discovery, email validate, save to CRM. Admin-only.',
    icon: 'Building2',
    adminOnly: true,
    tool_ids: [
      'b2b_company_search', 'b2b_manufacturer_search', 'b2b_research_validate', 'company_website_scrape', 'company_registry_lookup',
      'industrial_facility_search', 'company_enrichment', 'contact_discovery', 'email_validate', 'save_to_crm',
      'scrape_materials_from_url', 'suggest_extraction_fields',
    ],
    quick_starts: [
      {
        label: 'Find factories', description: 'Real plants from the EU industrial register',
        icon: 'Factory',
        prompt: 'Find ceramic tile factories in Poland',
        done: 'Here are the plants on the EU industrial register.',
        promptTemplate: 'Find {{sector}} factories in {{country}}',
        run: { tool: 'industrial_facility_search' },
        // autoFields derives the `sector` select — all 13 of them — from the tool's own z.enum.
        // Hand-writing them is how five tools' options went stale and invisible (CLAUDE.md →
        // Agent tools); the manifest is the single source and the form reads it.
        autoFields: true,
      },
      {
        label: 'Scrape Materials from a Page', description: 'Pull products off a supplier URL',
        icon: 'Globe',
        prompt: 'Scrape the materials from https://example-supplier.com/collections/porcelain',
        done: 'I\'ve scraped the products off that page.',
        promptTemplate: 'Scrape the materials from {{url}}',
        run: { tool: 'scrape_materials_from_url' },
        // autoFields derives the `detail` select (quick / full) from the tool's own z.enum, so
        // the options cannot drift from the schema the way hand-written ones did.
        autoFields: true,
        form: [
          { key: 'url', label: 'Page URL', kind: 'text', required: true, placeholder: 'https://example-supplier.com/collections/porcelain' },
        ],
      },
      {
        label: 'Find companies',
        description: 'Any company type, proven from its own site',
        prompt: 'Find companies of a chosen type in a target market.',
        done: 'Here are the companies I found, with the unverified ones listed separately.',
        icon: 'Building2',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'porcelain tile' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Spain — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Find manufacturers',
        description: 'Factories in a target market',
        prompt: 'Find manufacturers in a target market.',
        done: 'Here are the manufacturers I found, with the unverified ones listed separately.',
        icon: 'Factory',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' }, fixedArgs: { company_types: ['manufacturer'] } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'porcelain tile' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Spain — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Find stock / surplus traders',
        description: 'End-of-series, second-choice and liquidation sellers',
        prompt: 'Find stock and surplus traders in a target market.',
        done: 'Here are the stock and surplus traders I found, with the unverified ones listed separately.',
        icon: 'Building2',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' }, fixedArgs: { company_types: ['stock_trader'] } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'ceramic tiles' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Italy — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Enrich a company', description: 'Apollo data for a known domain', icon: 'Building2',
        prompt: 'Pull Apollo enrichment for a single company.',
        done: 'I\'ve pulled the Apollo enrichment for that domain.',
        promptTemplate: 'Pull Apollo enrichment for {{domain}}.',
        // company_name is REQUIRED by the schema; collecting only the domain made
        // every click fail validation before it reached Apollo.
        run: { tool: 'company_enrichment', argMap: { company: 'company_name' } },
        form: [
          { key: 'company', label: 'Company Name', kind: 'text', required: true, placeholder: 'Paradyż' },
          { key: 'domain', label: 'Company Domain', kind: 'text', placeholder: 'example.com' },
          { key: 'country', label: 'Country', kind: 'country', placeholder: 'Any market' },
        ],
      },
      {
        label: 'Find contacts', description: 'Decision-maker emails for a company', icon: 'Mail',
        prompt: 'Find decision-maker emails at a company.',
        done: 'I\'ve found decision-maker contacts there.',
        promptTemplate: 'Find decision-maker contacts ({{titles}}) at {{domain}}.',
        run: { tool: 'contact_discovery', argMap: { titles: 'roles' }, coerce: { roles: 'csv' } },
        form: [
          { key: 'domain', label: 'Company Domain', kind: 'text', required: true, placeholder: 'example.com' },
          { key: 'titles', label: 'Target Roles', kind: 'text', default: 'CEO, Procurement, Sales' },
        ],
      },
    ],
  },
  {
    id: 'sub-agents',
    capability: 'workspace.manage',
    name: 'Sub-agents',
    description: 'Deep research / analytics / business / product sub-agents. Admin-only.',
    icon: 'Bot',
    adminOnly: true,
    tool_ids: [
      'research_analysis', 'analytics_analysis', 'business_analysis', 'product_analysis',
    ],
    quick_starts: [
      {
        label: 'Deep Research', description: 'Multi-step open-ended research', icon: 'Bot',
        prompt: 'Run a deep research analysis.',
        done: 'I\'ve finished the research and written it up.',
        promptTemplate: 'Run a deep research analysis on: {{topic}}',
        run: { tool: 'research_analysis', argMap: { topic: 'query' } },
        form: [
          { key: 'topic', label: 'Research Question', kind: 'textarea', required: true, placeholder: "the EU Green Deal's impact on construction materials" },
        ],
      },
      {
        label: 'Platform Analytics', description: 'Usage / metric breakdowns', icon: 'Bot',
        prompt: 'Run an analytics question against the platform.',
        done: 'I\'ve run that analytics breakdown.',
        promptTemplate: 'Run a platform analytics question: {{question}}',
        run: { tool: 'analytics_analysis', argMap: { question: 'query' } },
        form: [
          { key: 'question', label: 'What to investigate', kind: 'textarea', required: true, placeholder: 'How many active subjects do we have in mention monitoring this week?' },
        ],
      },
      {
        label: 'Business Breakdown', description: 'Revenue / customer / GMV', icon: 'Bot',
        prompt: 'Run a business-side analysis.',
        done: 'I\'ve run that business breakdown.',
        promptTemplate: 'Run a business-side analysis: {{question}}',
        run: { tool: 'business_analysis', argMap: { question: 'query' } },
        form: [
          { key: 'question', label: 'What to break down', kind: 'textarea', required: true, placeholder: 'Top 10 customers by quote value this quarter' },
        ],
      },
    ],
  },
  {
    id: 'admin-misc',
    capability: 'workspace.manage',
    name: 'Admin Utilities',
    description: 'Background task dispatch, price lookup, DataForSEO escape hatch, and the three ops diagnostics — service health, Sentry errors for a job, and raw job/chunk/product counts.',
    icon: 'Wrench',
    adminOnly: true,
    // The three ops tools were homed in NO cluster, on the stated intent that they are "bound
    // only by an explicit agent config, never by a toolkit". That intent cannot hold: the
    // startup filter keeps `config.tools.filter((t) => toolkitToolIds.has(t))` for every
    // non-curated agent, so an unclustered tool is stripped even when an agent lists it. They
    // were also listed by no agent, so they were unreachable twice over — the 2026-08-26 sweep
    // got "not available for this agent or your role" for all three as an ADMIN.
    tool_ids: [
      'workspace_capabilities',
      'dispatch_background_task', 'price_lookup', 'submit_price_proposal', 'set_product_price', 'factory_pricing', 'customer_discounts', 'seo_dataforseo_call',
      'checkServerHealth', 'querySentry', 'queryDatabase',
    ],
    quick_starts: [
      {
        label: 'Pricing KB Lookup', description: 'Admin-curated price data', icon: 'Wrench',
        prompt: 'Pull a pricing-KB entry.',
        done: 'I\'ve pulled the pricing-KB entry.',
        promptTemplate: 'Pull the pricing-KB entry for "{{query}}".',
        run: { tool: 'price_lookup', argMap: { query: 'product_name' } },
        form: [
          { key: 'query', label: 'Product / SKU', kind: 'text', required: true, placeholder: 'Crema Marfil 600x600' },
        ],
      },
      {
        label: 'Factory Pricing', description: 'Our discount and selling price per factory', icon: 'Wrench',
        prompt: 'Show how a factory is priced. Ask me which one.',
        promptTemplate: 'Show the price lists, our discount and the retail rule for the factory "{{factory}}".',
        form: [
          { key: 'factory', label: 'Factory', kind: 'text', required: true, placeholder: 'Keros' },
        ],
      },
      {
        label: 'Customer Discount', description: 'A discount on a factory or a category', icon: 'Wrench',
        prompt: 'Give a customer a discount on a factory or a category. Ask me for the details.',
        promptTemplate: 'Give the customer "{{customer}}" {{percent}}% off {{scope}}.',
        form: [
          { key: 'customer', label: 'Customer', kind: 'text', required: true, placeholder: 'Company or contact name' },
          { key: 'scope', label: 'Factory or Category', kind: 'text', required: true, placeholder: 'Keros' },
          { key: 'percent', label: 'Discount %', kind: 'number', required: true, placeholder: '20' },
        ],
      },
    ],
  },
  {
    id: 'catalog-ingestion',
    capability: 'workspace.manage',
    name: 'Catalogue Ingestion',
    description: 'Every catalogue import: a supplier PDF (discover, review, embed once), an XML feed (detect fields, preview, import, schedule), a CSV sheet, and catalogue exports.',
    icon: 'Wrench',
    adminOnly: true,
    tool_ids: ['ingest_catalog', 'ingestion_report', 'import_catalog_data'],
    quick_starts: [
      {
        label: 'Ingest a catalogue', description: 'Attach the PDF; it stops after discovery for your review', icon: 'Wrench',
        prompt: 'Ingest the attached catalogue PDF. Stop after discovery so I can review the products, and do not embed yet.',
        done: 'I\'ve asked to start the ingestion.',
        promptTemplate: 'Ingest the attached catalogue PDF as "{{title}}" in category {{category}}. Stop after discovery for review and do not embed yet.',
        form: [
          { key: 'title', label: 'Catalogue Name', kind: 'text', required: true, placeholder: 'Keros Actual 2026' },
          { key: 'category', label: 'Material Category Key', kind: 'text', required: true, placeholder: 'tiles' },
        ],
      },
      {
        label: 'Ingestion Status', description: 'Where a catalogue is and what waits on you', icon: 'Wrench',
        prompt: 'Show the status of my latest catalogue ingestion.',
        done: 'Here is where that ingestion stands.',
        promptTemplate: 'Show the ingestion status of "{{document}}".',
        run: { tool: 'ingest_catalog', argMap: { document: 'document' }, fixedArgs: { action: 'status' } },
        form: [
          { key: 'document', label: 'Catalogue (File Name)', kind: 'text', required: true, placeholder: 'keros_actual' },
        ],
      },
      {
        label: 'Review Discovered Products', description: 'The list a parked ingestion waits on', icon: 'Wrench',
        prompt: 'Show the discovered products waiting for my review.',
        done: 'Here is the discovered product list.',
        promptTemplate: 'Show the discovered products of "{{document}}" waiting for review.',
        run: { tool: 'ingest_catalog', argMap: { document: 'document' }, fixedArgs: { action: 'review' } },
        form: [
          { key: 'document', label: 'Catalogue (File Name)', kind: 'text', required: true, placeholder: 'keros_actual' },
        ],
      },
      {
        label: 'Ingestion Corrections', description: 'What the pipeline fixed, degraded or left for you', icon: 'Wrench',
        prompt: 'Show what the ingestion pipeline corrected, degraded or left for a decision.',
        done: 'Here is what the ingestion pipeline changed on its own.',
        promptTemplate: 'Show the ingestion corrections for "{{document}}".',
        run: { tool: 'ingestion_report', argMap: { document: 'document' }, fixedArgs: { action: 'report' } },
        form: [
          { key: 'document', label: 'Catalogue (file name, optional)', kind: 'text', placeholder: 'keros_actual' },
        ],
      },
      {
        label: 'Import an XML feed', description: 'Attach the XML or give its link; it maps the fields and asks before importing', icon: 'Wrench',
        prompt: 'Import the attached XML product feed. Detect its fields and show me the mapping and one preview product before importing.',
        done: 'Reading the feed now.',
        promptTemplate: 'Import the XML product feed {{source}} into category {{category}}. Detect its fields and show me the mapping and one preview product before importing.',
        form: [
          { key: 'source', label: 'Feed Link (or leave empty and attach the file)', kind: 'text', placeholder: 'https://supplier.example/feed.xml' },
          { key: 'category', label: 'Material Category Key', kind: 'text', required: true, placeholder: 'tiles' },
        ],
      },
      {
        label: 'Import a CSV sheet', description: 'Attach the CSV; it counts the rows and asks before writing', icon: 'Wrench',
        prompt: 'Import the attached CSV product sheet into the catalogue.',
        done: 'Reading the sheet now.',
      },
      {
        label: 'Export the catalogue', description: 'A CSV download link to every product (ask for JSON or XML in chat)', icon: 'Wrench',
        prompt: 'Export the catalogue as CSV and give me the download link.',
        done: 'Here is the export.',
        run: { tool: 'import_catalog_data', fixedArgs: { action: 'export', format: 'csv' } },
      },
      {
        label: 'Import History', description: 'Recent XML and CSV imports and their status', icon: 'Wrench',
        prompt: 'Show my recent catalogue imports.',
        done: 'Here are the recent imports.',
        run: { tool: 'import_catalog_data', fixedArgs: { action: 'history' } },
      },
    ],
  },
];

/** Always-on toolkit IDs (cannot be disabled by the user). */
export const ALWAYS_ON_TOOLKIT_IDS = TOOLKITS.filter((t) => t.alwaysOn).map((t) => t.id);

/**
 * Toolkit → Hub mapping — lets the toolkit picker group clusters by the
 * SAME Hubs as the app launcher, so "toolkits under each Hub" lines up with the menu. Toolkits with
 * no entry (core, tech-radar, sub-agents, admin-misc) fall into an "Other" group. Kept as a map
 * (not a per-entry field) so it's one readable place and doesn't touch every TOOLKITS row.
 */
export const TOOLKIT_HUB: Record<string, HubId> = {
  // Marketing
  'google-ads': 'marketing',
  'creative-studio': 'marketing',
  mentions: 'marketing', 'job-research': 'marketing', 'flows-toolkit': 'marketing', social: 'marketing', 'social-research': 'marketing',
  'email-marketing': 'marketing', messaging: 'service', inbox: 'service', mail: 'service', reviews: 'service',
  'price-monitoring': 'sales',
  'signals-hiring': 'marketing', 'signals-technographics': 'marketing', 'signals-intent': 'marketing', 'signals-described': 'marketing',
  'seo-research': 'marketing', 'seo-domain': 'marketing', 'seo-backlinks': 'marketing',
  'seo-content': 'marketing', 'seo-multi-engine': 'marketing', 'seo-composite': 'marketing', 'seo-pages': 'marketing', 'seo-article': 'marketing',
  // The newest SEO cluster and the only one that was missing from both maps: unmapped toolkits
  // fall into the picker's "Other" group beside core and admin-misc, so AI Search Visibility sat
  // apart from the seven siblings it belongs with — findable only by someone already scrolling.
  'ai-visibility': 'marketing',
  // Nine clusters were in neither map, not just this one, so they all landed in the same catch-all
  // group. Placed from the hub the matching NAV item already uses rather than a fresh opinion —
  // Real Estate is hub 'sales' in SIDEBAR_NAV_ITEMS, so its toolkit is too.
  'website-embed': 'marketing',
  // Sales
  quotes: 'sales', 'knowledge-graph': 'sales', b2b: 'sales', crm: 'sales', appointments: 'sales',
  'custom-fields': 'sales',
  'real-estate': 'sales', sourcing: 'sales', calculators: 'sales',
  // Web Research sits beside B2B rather than under Marketing: the questions it answers here are
  // sourcing and competitor ones — who makes this, who already represents it in our market — and
  // b2b_company_search is the tool people reach for it alongside.
  'web-research': 'sales',
  // Finance
  stock: 'finance', finance: 'finance', contracts: 'finance',
  'trip-expenses': 'finance', travel: 'finance', expenses: 'finance', 'company-assets': 'finance',
  // Studio
  catalogs: 'studio', 'catalog-ingestion': 'studio', 'field-registry': 'studio', 'ops-desk': 'operator', 'presentation-sheets': 'studio', projects: 'studio', construction: 'studio', generation: 'studio',
  'project-assessment': 'studio',
  'showroom-scenes': 'studio',
  'finance-assessment': 'finance',
  'real-estate-assessment': 'sales',
  // People
  hr: 'people', 'my-hr': 'people',
};

export function getToolkitHub(id: string): HubId | undefined {
  return TOOLKIT_HUB[id];
}

/** Approximate token cost of a toolkit (rough — useful for the picker UI). */
export function toolkitTokenEstimate(toolkit: ToolkitDefinition): number {
  return toolkit.tool_ids.length * APPROX_TOKENS_PER_TOOL;
}

/** Get all toolkits the user can see, filtered by role + module enablement. */
export function getAccessibleToolkits(
  role: 'viewer' | 'member' | 'admin' | 'owner',
  enabledModules: string[] = [],
  can?: (capability: Capability) => boolean,
): ToolkitDefinition[] {
  const isAdmin = role === 'admin' || role === 'owner';
  return TOOLKITS.filter((t) => {
    if (t.adminOnly && !isAdmin) return false;
    if (t.moduleSlug && !enabledModules.includes(t.moduleSlug)) return false;
    if (t.capability && can && !(typeof t.capability === 'string' ? [t.capability] : t.capability).some(can)) return false;
    return true;
  });
}

/** Resolve a list of toolkit IDs to a deduped list of tool IDs. */
export function resolveToolkitsToTools(toolkitIds: string[]): string[] {
  const out = new Set<string>();
  for (const tk of TOOLKITS) {
    if (toolkitIds.includes(tk.id) || tk.alwaysOn) {
      for (const id of tk.tool_ids) out.add(id);
    }
  }
  return [...out];
}

/** Reverse lookup: given a tool ID, what toolkit(s) does it belong to? */
export function findToolkitsForTool(toolId: string): ToolkitDefinition[] {
  return TOOLKITS.filter((t) => t.tool_ids.includes(toolId));
}

/**
 * Render a quick-start `promptTemplate` by substituting `{{key}}` placeholders
 * with collected form values. Unfilled optional placeholders collapse to empty,
 * then doubled spaces / orphaned punctuation left behind are tidied so the final
 * message reads naturally.
 */
/**
 * Build a structured tool-input object from collected form values + a `run`
 * descriptor. Empty/whitespace fields are dropped so the tool's own defaults
 * apply. Coercions are keyed by the RESOLVED tool-arg name (post-argMap).
 */
export function buildToolInput(
  run: ToolkitQuickStartRun,
  values: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(run.fixedArgs ?? {}) };
  for (const [fieldKey, raw] of Object.entries(values)) {
    const argName = run.argMap?.[fieldKey] ?? fieldKey;
    const v = (raw ?? '').trim();
    if (v === '') continue; // let the tool default apply
    const coercion = run.coerce?.[argName];
    if (coercion === 'number') {
      const n = Number(v);
      if (!Number.isNaN(n)) out[argName] = n;
    } else if (coercion === 'boolean') {
      out[argName] = v === 'true';
    } else if (coercion === 'csv') {
      out[argName] = v.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (coercion === 'lines') {
      out[argName] = v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    } else {
      out[argName] = v;
    }
  }
  return out;
}

export function renderPromptTemplate(
  template: string,
  values: Record<string, string>,
): string {
  let out = template.replace(
    /\{\{\s*([\w.]+)\s*\}\}/g,
    (_m, key: string) => (values[key] ?? '').trim(),
  );
  out = out
    .replace(/\(\s*[\w ]+:\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')      // collapse doubled spaces
    .replace(/\s+([.,;])/g, '$1')    // drop space before punctuation
    .replace(/\(\s*\)/g, '')         // drop empty parens left by optional fields
    .replace(/[ \t]+\n/g, '\n')      // trailing spaces per line
    .trim();
  return out;
}

/**
 * Which agents own (have access to) a toolkit's tools? Derived dynamically by
 * intersecting the toolkit's tool_ids with each agent's tools[]. Used by the
 * onLaunch path in AgentHub to auto-switch agent so a user clicking a Catalogs
 * quick-start while on Interior Designer doesn't get a "tools not available"
 * reply. Returns at least one agent ID; defaults to ['kai'] when no agent is
 * found (defensive — most toolkits live on KAI).
 */
/**
 * Toolkit → owning AGENT ids (backend AGENT_CONFIGS agent ids, incl. the Agent-Fabric specialists
 * Hermes/Edith/Trinity/Pepper/Vision). This is the source of truth the toolkit PICKER uses to scope
 * clusters to the selected agent — the frontend `AGENTS` catalog only lists kai/interior-designer/
 * demo, so a computed heuristic could never attribute e.g. the Social toolkit to Hermes. Mirrors
 * the specialist tool lists in supabase/functions/agent-chat/index.ts (AGENT_CONFIGS). `kai` owns
 * everything (generalist), so it's implicit — omit it here and add it in getToolkitOwnerAgents.
 */
export const TOOLKIT_AGENTS: Record<string, string[]> = {
  // Marketing → Edith
  'seo-research': ['marketing'], 'seo-domain': ['marketing'], 'seo-backlinks': ['marketing'],
  'seo-content': ['marketing'], 'seo-multi-engine': ['marketing'], 'seo-composite': ['marketing'], 'seo-pages': ['marketing'],
  'seo-article': ['marketing'], mentions: ['marketing'], 'email-marketing': ['marketing'],
  // Same omission, worse consequence: with no owning agent the picker cannot scope this cluster
  // to Edith, so selecting her hid the one toolkit that answers "do LLMs mention us at all".
  'ai-visibility': ['marketing'],
  'google-ads': ['marketing'],
  // Social + WhatsApp + Inbox + Reviews → Hermes (the comms agent)
  social: ['social-media'], 'social-research': ['social-media'], messaging: ['social-media'], inbox: ['social-media'], reviews: ['social-media'],
  // Finance / quotes → Trinity
  quotes: ['erp'], finance: ['erp'], 'knowledge-graph': ['erp', 'product-business'],
  // Product & business → Pepper
  catalogs: ['product-business'], b2b: ['product-business'], 'tech-radar': ['product-business'],
  'field-registry': ['product-business'],
  'job-research': ['product-business'], 'price-monitoring': ['product-business'], crm: ['product-business'],
  'signals-hiring': ['product-business'], 'signals-technographics': ['product-business'], 'signals-intent': ['product-business'],
  'signals-described': ['product-business'],
  // Studio / interior → Vision
  generation: ['interior-designer'], 'presentation-sheets': ['interior-designer'],
  projects: ['interior-designer', 'erp'],
  // Same two owners as the projects cluster: Vision runs the engagement, Trinity reads its money.
  'project-assessment': ['interior-designer', 'erp'],
  // Trinity owns the books; Baxter owns the listings.
  'finance-assessment': ['erp'],
  'real-estate-assessment': ['property-advisor'],
  // Contracts → Trinity (finance/legal) — also on kai via the generalist
  contracts: ['erp'],
  // Real estate + the viewings calendar → Baxter. Baxter is the ONLY specialist that binds
  // `manage_real_estate` and `manage_appointments`, and it owned no cluster at all until now:
  // the picker scopes to the selected agent, so picking Baxter hid the one toolkit it exists
  // for and left it with nothing but the three always-on clusters — the ai-visibility shape
  // one row up, on a whole agent instead of one cluster.
  'real-estate': ['property-advisor'], appointments: ['property-advisor'],
  // Operating expenses + the storefront widget → Trinity. Both are bound by `erp` in full and
  // by no other specialist; `expenses` in particular was invisible from every browse surface
  // while Trinity is the agent that books them.
  expenses: ['erp'], 'website-embed': ['erp'],
  // Admin/analysis helpers
  'sub-agents': ['marketing', 'product-business'],
  // `admin-misc` is deliberately NOT owned by a specialist. It holds the platform-ops trio
  // (checkServerHealth / querySentry / queryDatabase — a service-role reader with no tenancy of
  // its own) beside two utilities, and declaring Edith and Pepper its owners offered them a
  // cluster whose tools they mostly do not bind. The honest resolution is the other direction
  // from the clusters above: an ops grab-bag belongs to the operator, so it stays on the
  // generalist.
};

/**
 * The hidden generalist. It owns every toolkit, which is why it is listed FIRST by
 * `getToolkitOwnerAgents` — and why `owners[0]` must never be read as "the agent to
 * run this". Use `resolveToolkitAgent` for that.
 */
export const GENERALIST_AGENT_ID = 'kai';

export function getToolkitOwnerAgents(toolkit: ToolkitDefinition): string[] {
  // kai (the generalist) owns every toolkit; specialists own the clusters in TOOLKIT_AGENTS.
  if (TOOLKIT_AGENTS[toolkit.id]) return ['kai', ...TOOLKIT_AGENTS[toolkit.id]];
  // Fallback for unmapped clusters: compute from the (partial) frontend catalog.
  const owners = new Set<string>();
  for (const a of AGENTS) {
    const agentToolIds = new Set(a.tools.map((t) => t.id));
    if (toolkit.tool_ids.some((tid) => agentToolIds.has(tid))) owners.add(a.id);
  }
  owners.add('kai');
  return [...owners];
}

/**
 * The clusters an agent is PICKED FOR — its own, excluding the generalist's implicit
 * ownership of everything and excluding the always-on Core/Web/Calculators every agent
 * carries. This is what the canvas empty state offers, so choosing Vision from the agent
 * dropdown answers with staging/sheets/projects instead of the same three always-on
 * clusters every other agent shows.
 */
export function getAgentSignatureToolkits(
  agentId: string,
  role: 'viewer' | 'member' | 'admin' | 'owner' = 'member',
  enabledModules: string[] = [],
): ToolkitDefinition[] {
  const order = Object.keys(TOOLKIT_AGENTS);
  return getAccessibleToolkits(role, enabledModules)
    .filter((t) => !t.alwaysOn && (TOOLKIT_AGENTS[t.id] ?? []).includes(agentId))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** Which agent should run a toolkit's quick-start, given who is selected right now. */
export function resolveToolkitAgent(toolkit: ToolkitDefinition, currentAgentId: string): string {
  const owners = getToolkitOwnerAgents(toolkit);
  if (owners.includes(currentAgentId)) return currentAgentId;
  return owners.find((a) => a !== GENERALIST_AGENT_ID) ?? owners[0] ?? currentAgentId;
}
