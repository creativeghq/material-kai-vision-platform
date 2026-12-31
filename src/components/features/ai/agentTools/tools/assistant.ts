import type { AgentToolEntry } from '../types';

export const ASSISTANT_TOOLS: AgentToolEntry[] = [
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
      'Find me 5 matt grey products for a modern bathroom',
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
    id: 'open_product_lab', name: 'How It Works', category: 'Calculators',
    credits: 0,
    desc: 'Explain how a product works in given conditions, with figures: heat pumps, radiators, underfloor heating, insulation, windows, air conditioners, ventilation, lamps, showers, pipes, tiles, tile adhesive, vinyl floors and saunas. Links the interactive article that shows it. Free, instant, no upstream API.',
    examples: [
      'What COP will a heat pump get at −10 °C with radiators?',
      'How does a heat pump work when it is freezing outside?',
      'What does R10 mean, and is it enough for a bathroom?',
      'Will my radiators still work with 45 °C water?',
      'What size sauna heater do I need for 8 m³ with a glass front?',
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
      'Estimate a bathroom renovation with 5 m² of floor and 20 m² of walls',
    ],
  },
];
