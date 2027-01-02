import type { ToolkitDefinition } from '../types';

export const CUSTOMERS_TOOLKITS: ToolkitDefinition[] = [
  {
    id: 'docs',
    capability: 'workspace.read',
    name: 'Workspace Docs',
    description: 'Search, write, and propose edits to your workspace\'s internal documents, and fill in the audit and document templates you keep in the knowledge base.',
    icon: 'FileText',
    tool_ids: ['search_workspace_docs', 'manage_docs', 'document_templates'],
    quick_starts: [
      { label: 'Search Docs', description: 'Find something in your docs', prompt: 'Search my workspace documents for…', icon: 'Search' },
      {
        label: 'Our Templates', description: 'List the audit and document templates we keep', icon: 'ListChecks',
        prompt: 'List the document templates we keep in Audits & Templates, with what each one is for.',
        done: 'Here are the templates we keep.',
        run: { tool: 'document_templates', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Fill in a Template', description: 'Generate a document from one of our templates', icon: 'FileText',
        prompt: 'Generate a document from one of our Audits & Templates templates — show me the list first, then fill the one I pick.',
      },
      {
        label: 'Write a Doc', description: 'Draft a new internal doc', icon: 'Plus',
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
        label: 'Send a Message', description: 'Send a WhatsApp to a customer', icon: 'Send',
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
    tool_ids: ['create_company_from_vat', 'enrich_company_from_aade', 'manage_crm', 'manage_deal', 'manage_leads', 'customer_health', 'manage_counterparty_bank_account', 'manage_service_visits', 'manage_warranties', 'manage_merchandise', 'manage_supplier_sites'],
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
      {
        label: 'Supplier Sites', description: 'Where we buy online with a business login', icon: 'Globe',
        prompt: 'Which supplier websites do we buy from?',
        done: 'Here are the supplier sites we have a login for.',
        promptTemplate: 'Which supplier websites do we buy from?',
        run: { tool: 'manage_supplier_sites', fixedArgs: { action: 'find' } },
      },
      { label: 'Refresh from ΑΑΔΕ', description: 'Update an existing company from ΑΑΔΕ', prompt: 'Refresh a company\'s details from ΑΑΔΕ — I\'ll tell you which one.', icon: 'RefreshCw' },
      {
        label: 'Add a Contact', description: 'Add a person to the CRM', icon: 'UserPlus',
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
        label: 'Log an Activity', description: 'Record a note/call on a contact', icon: 'Pencil',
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
      { label: 'Draft a Campaign', description: 'Compose a draft campaign to a CRM audience', prompt: 'Draft an email campaign — show me my templates and audience categories first.', icon: 'Plus' },
      {
        label: 'Write Campaign Copy', description: 'Subject options, preview text and a body outline', icon: 'Pencil',
        prompt: 'Write the copy for an email campaign.',
        done: 'I\'ve drafted three subject lines, the preview text and a body outline, each checked against the email writing rules.',
        run: { tool: 'manage_email_campaign', fixedArgs: { action: 'write_copy' } },
        form: [
          { key: 'brief', label: 'What Is the Email About?', kind: 'text', required: true, placeholder: 'Our new range is in the showroom; invite architects to see it' },
          { key: 'audience', label: 'Who Receives It', kind: 'text', placeholder: 'Architects and interior designers in Athens' },
        ],
      },
      {
        label: 'Check Before Sending', description: 'Template, links, subject, sender and reply-to',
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
        label: 'Track a Job Search', description: 'Start a background search with a daily digest', icon: 'Plus',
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
        label: 'New Matches', description: 'What your signals found', icon: 'Building2',
        prompt: 'Show the new matches on my signals.',
        done: 'Here is what your signals found lately.',
        run: { tool: 'manage_signal', fixedArgs: { action: 'matches' } },
      },
      {
        label: 'Save a Signal', description: 'Watch the market continuously', icon: 'Plus',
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
          { key: 'description', label: 'What to watch for', kind: 'text', required: true, placeholder: 'Construction or design companies opening a new showroom in Greece' },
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
        label: 'Find by a Field', description: 'Records with a given value', icon: 'Search',
        prompt: 'Find records by one of my custom fields.',
        promptTemplate: 'Find the records where {{criteria}}. Use my custom fields.',
        form: [
          { key: 'criteria', label: 'What to find', kind: 'text', required: true, placeholder: 'contacts whose Customer Tier is Gold' },
        ],
      },
      {
        label: 'Add a Field', description: 'A new field on a record type', icon: 'Plus',
        prompt: 'Add a new custom field for me.',
        promptTemplate: 'Add a custom field: {{field}}. Confirm the record type, field type and options with me first.',
        form: [
          { key: 'field', label: 'Field', kind: 'text', required: true, placeholder: 'a dropdown "Lead Temperature" with Hot, Warm, Cold on leads' },
        ],
      },
    ],
  },
];
