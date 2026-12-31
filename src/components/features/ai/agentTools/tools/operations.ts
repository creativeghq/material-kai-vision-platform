import type { AgentToolEntry } from '../types';

export const OPERATIONS_TOOLS: AgentToolEntry[] = [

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
      'Build me a complete catalog called "Spring 2026 — New Range" from these source PDFs: <pdf_id_1>, <pdf_id_2>. Pull all white products, generate the PDF, then publish.',
      'Start a new catalog "Spring 2026 — New Range" for Vasilis Imports.',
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
      'From the attached PDFs, pull all white products with a matt finish',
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
      'Add <product name> at €24.50 to the "New Arrivals" section',
      'Add product <product_id> to the "Wood" section, pulling price from price monitoring',
    ],
  },
  {
    id: 'find_image_for_material', name: 'Find Image', category: 'Catalogs',
    adminOnly: true, moduleSlug: 'presentation-catalogs',
    workflowOf: 'catalog', workflowStep: 6,
    desc: 'Step 6 of 8 — search platform DB first, then web, for candidate images for a material. Run after Add Material when needs_image:true.',
    examples: [
      'Find candidate images for "<product name>"',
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
      'Publish catalog <catalog_id> with slug "spring-2026-new-range"',
    ],
  },
];
