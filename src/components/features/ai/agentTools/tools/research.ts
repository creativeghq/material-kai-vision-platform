import type { AgentToolEntry } from '../types';

export const RESEARCH_TOOLS: AgentToolEntry[] = [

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
      'Find building-material stock and surplus traders in Italy',
      'Find bathroom-furniture distributors in Romania',
    ],
  },
  {
    id: 'b2b_manufacturer_search', name: 'Manufacturer Search', category: 'B2B Research',
    adminOnly: true,
    desc: 'Company Search pinned to manufacturers. Kept as an alias while callers move to Company Search.',
    examples: [
      'Find me 10 building-material manufacturers in Spain',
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
      'Scrape the materials from https://example-supplier.com/collections/new',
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
      'Find metal-processing factories in Poland',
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
];
