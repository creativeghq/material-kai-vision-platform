import type { ToolkitDefinition } from '../types';

export const CATALOGUE_TOOLKITS: ToolkitDefinition[] = [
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
        label: 'Find Factories', description: 'Real plants from the EU industrial register',
        icon: 'Factory',
        prompt: 'Find metal-processing factories in Poland',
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
        prompt: 'Scrape the materials from https://example-supplier.com/collections/new',
        done: 'I\'ve scraped the products off that page.',
        promptTemplate: 'Scrape the materials from {{url}}',
        run: { tool: 'scrape_materials_from_url' },
        // autoFields derives the `detail` select (quick / full) from the tool's own z.enum, so
        // the options cannot drift from the schema the way hand-written ones did.
        autoFields: true,
        form: [
          { key: 'url', label: 'Page URL', kind: 'text', required: true, placeholder: 'https://example-supplier.com/collections/new' },
        ],
      },
      {
        label: 'Find Companies',
        description: 'Any company type, proven from its own site',
        prompt: 'Find companies of a chosen type in a target market.',
        done: 'Here are the companies I found, with the unverified ones listed separately.',
        icon: 'Building2',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'building materials' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Spain — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Find Manufacturers',
        description: 'Factories in a target market',
        prompt: 'Find manufacturers in a target market.',
        done: 'Here are the manufacturers I found, with the unverified ones listed separately.',
        icon: 'Factory',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' }, fixedArgs: { company_types: ['manufacturer'] } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'building materials' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Spain — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Find Stock / Surplus Traders',
        description: 'End-of-series, second-choice and liquidation sellers',
        prompt: 'Find stock and surplus traders in a target market.',
        done: 'Here are the stock and surplus traders I found, with the unverified ones listed separately.',
        icon: 'Building2',
        run: { tool: 'b2b_company_search', argMap: { industry: 'category', count: 'limit' }, fixedArgs: { company_types: ['stock_trader'] } },
        autoFields: true,
        form: [
          { key: 'industry', label: 'Product / Industry', kind: 'text', required: true, placeholder: 'building materials' },
          { key: 'country', label: 'Country / Region', kind: 'text', placeholder: 'Italy — leave empty for every market' },
          { key: 'count', label: 'How many?', kind: 'number', default: '8' },
        ],
      },
      {
        label: 'Enrich a Company', description: 'Apollo data for a known domain', icon: 'Building2',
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
        label: 'Find Contacts', description: 'Decision-maker emails for a company', icon: 'Mail',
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
          { key: 'query', label: 'Product / SKU', kind: 'text', required: true, placeholder: 'Product name or SKU' },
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
        label: 'Ingest a Catalogue', description: 'Attach the PDF; it stops after discovery for your review', icon: 'Wrench',
        prompt: 'Ingest the attached catalogue PDF. Stop after discovery so I can review the products, and do not embed yet.',
        done: 'I\'ve asked to start the ingestion.',
        promptTemplate: 'Ingest the attached catalogue PDF as "{{title}}" in category {{category}}. Stop after discovery for review and do not embed yet.',
        form: [
          { key: 'title', label: 'Catalogue Name', kind: 'text', required: true, placeholder: 'Keros Actual 2026' },
          { key: 'category', label: 'Material Category Key', kind: 'text', required: true, placeholder: 'lighting' },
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
        label: 'Import an XML Feed', description: 'Attach the XML or give its link; it maps the fields and asks before importing', icon: 'Wrench',
        prompt: 'Import the attached XML product feed. Detect its fields and show me the mapping and one preview product before importing.',
        done: 'Reading the feed now.',
        promptTemplate: 'Import the XML product feed {{source}} into category {{category}}. Detect its fields and show me the mapping and one preview product before importing.',
        form: [
          { key: 'source', label: 'Feed Link (or leave empty and attach the file)', kind: 'text', placeholder: 'https://supplier.example/feed.xml' },
          { key: 'category', label: 'Material Category Key', kind: 'text', required: true, placeholder: 'lighting' },
        ],
      },
      {
        label: 'Import a CSV Sheet', description: 'Attach the CSV; it counts the rows and asks before writing', icon: 'Wrench',
        prompt: 'Import the attached CSV product sheet into the catalogue.',
        done: 'Reading the sheet now.',
      },
      {
        label: 'Export the Catalogue', description: 'A CSV download link to every product (ask for JSON or XML in chat)', icon: 'Wrench',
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
