import type { ToolkitDefinition } from '../types';

export const EVERYDAY_TOOLKITS: ToolkitDefinition[] = [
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
        label: 'Find a Record', description: 'Look anything up by name or number', icon: 'Search',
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
        label: 'Find Materials', description: 'Search the catalog by description', icon: 'Search',
        prompt: 'Find me 5 matt grey products for a modern bathroom',
        done: 'I\'ve searched the catalog — here\'s what matched.',
        promptTemplate: 'Find me {{count}} {{description}}.',
        run: { tool: 'material_search', argMap: { description: 'query', count: 'limit' }, coerce: { limit: 'number' } },
        // autoFields keeps the two hand-written fields (they override `query` and
        // `limit` by argMap) and ADDS the `aspect` select — colour / texture / style /
        // material — which the schema has always had and the UI never showed.
        autoFields: true,
        form: [
          { key: 'description', label: 'What are you looking for?', kind: 'text', required: true, placeholder: 'matt grey products for a modern bathroom' },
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
        label: 'Analyze Inspiration', description: 'Pull design tokens from any page', icon: 'Link',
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
        label: 'Search the Web', description: 'Answer a question from the open web, with sources', icon: 'Search',
        prompt: 'Which home renovation grants are open in Greece this year?',
        done: 'Here is what I found, with the sources.',
        // The template has to READ as a request: this string lands in the user's own chat bubble,
        // and a bare `{{query}}` renders as whatever fragment they typed with nothing around it.
        promptTemplate: 'Search the web and answer: {{query}}',
        run: { tool: 'web_search', argMap: { query: 'query' } },
        autoFields: true,
        form: [
          { key: 'query', label: 'What do you want to know?', kind: 'text', required: true, placeholder: 'Which home renovation grants are open in Greece this year?' },
        ],
      },
      {
        label: 'Read a Page', description: 'Fetch a URL in full — no summary', icon: 'FileText',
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
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
    ],
    quick_starts: [
      {
        // autoFields, not a hand-written form: between them these two tools declare
        // six enums (insulation, climate zone, emitter, glazing, A/C type) that no
        // UI had ever offered.
        label: 'Size a Heat Pump',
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
        label: 'See How a Heat Pump Performs',
        description: 'Estimated COP at an outdoor temperature and heating system, with the interactive article',
        icon: 'BookOpen',
        prompt: 'What COP will a heat pump get at -5 °C with existing radiators?',
      },
      {
        label: 'Compare Heating Costs',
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
        label: 'Price an Interior Design Project',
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
        label: 'Work Out How Many Tiles',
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
        label: 'Price a Kitchen',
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
        label: 'Tile a Floor',
        description: 'Boxes of a tile for your rooms or your project’s floor plan, plus adhesive and grout',
        icon: 'Grid3x3',
        prompt: 'How many boxes of a tile do I need for my floor? I can give you the room sizes, or use the rooms marked on my project’s floor plan.',
      },
      {
        label: 'Tile a project’s Floor Plan',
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
        label: 'Estimate a Renovation',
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
        label: 'Build My First Catalog',
        description: 'Walk me through the 8-step builder from scratch',
        prompt: 'Build a new catalog, then guide me through attaching source PDFs, extracting sections, generating the PDF, and publishing.',
        icon: 'Plus',
        workflow_id: 'catalog-build',
        promptTemplate: 'Start a new catalog titled "{{title}}" for {{client}}, then walk me through attaching source PDFs, extracting sections, generating the PDF, and publishing.',
        form: [
          { key: 'title', label: 'Catalog Title', kind: 'text', required: true, placeholder: 'Spring 2026 — New Range' },
          { key: 'client', label: 'Client Name', kind: 'text', required: true, placeholder: 'Vasilis Imports' },
        ],
      },
      {
        label: 'Translate an Existing PDF',
        description: 'Mirror a manufacturer PDF as a new catalog in one Vision pass',
        prompt: 'Translate one of my uploaded source PDFs into a brand-new catalog.',
        icon: 'BookOpen',
        workflow_id: 'catalog-translate',
      },
      {
        label: 'Resume a Draft',
        description: 'Continue building an in-progress catalog',
        prompt: 'List my draft catalogs and let me pick one to keep building.',
        icon: 'PencilLine',
        workflow_id: 'catalog-resume',
      },
      {
        label: 'Generate PDF (Grid or List)',
        description: 'Render the catalog PDF — pick a table list or an image grid',
        icon: 'FileText',
        prompt: 'Generate the PDF for one of my catalogs.',
        promptTemplate: 'Generate the PDF for catalog "{{catalog}}" using the {{layout}} layout{{proforma}}.',
        form: [
          { key: 'catalog', label: 'Which catalog?', kind: 'text', required: true, placeholder: 'Spring 2026 — New Range' },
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
        label: 'Send a Published Catalog',
        description: 'Email a published catalog to CRM categories',
        prompt: 'Show me my published catalogs so I can pick one to send to selected CRM categories.',
        icon: 'Send',
        workflow_id: 'catalog-send',
      },
      {
        label: 'Adjust Pricing',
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
        label: 'Track a Brand', description: 'Start monitoring a brand across news + blogs + LLM responses', icon: 'Plus',
        prompt: 'Start tracking mentions for a brand.',
        promptTemplate: 'Start tracking mentions for "{{subject}}" across {{sources}}. Configure alerts for spikes and negative sentiment.',
        form: [
          { key: 'subject', label: 'Brand / Product / Keyword to track', kind: 'text', required: true, placeholder: 'Acme' },
          { key: 'sources', label: 'Sources', kind: 'select', default: 'news, blogs, RSS and LLM responses', options: [
            { value: 'news, blogs, RSS and LLM responses', label: 'News + blogs + RSS + LLM (all)' },
            { value: 'news and blogs', label: 'News + Blogs Only' },
            { value: 'LLM responses', label: 'LLM responses only' },
          ] },
        ],
      },
      {
        label: 'Check LLM Visibility', description: 'See where major LLMs cite us', icon: 'Bot',
        prompt: 'Show me the LLM visibility snapshot for a tracked brand.',
        promptTemplate: 'Show me the LLM visibility snapshot for "{{subject}}".',
        form: [
          { key: 'subject', label: 'Which tracked brand / subject?', kind: 'text', required: true, placeholder: 'Acme' },
        ],
      },
      { label: 'Find Negatives', description: 'Surface negative-sentiment mentions for triage', prompt: 'List the most recent negative-sentiment mentions for any of my tracked subjects so I can triage them.', icon: 'AlertCircle' },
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
      { label: 'Track Prices', description: 'Start monitoring competitor prices on a product', prompt: 'Start tracking competitor prices for one of my products — help me pick which one.', icon: 'Plus' },
      { label: 'Price Check', description: 'See current competitor prices for a product', prompt: 'Show me what competitors are charging for one of my tracked products.', icon: 'Search' },
    ],
  },
];
