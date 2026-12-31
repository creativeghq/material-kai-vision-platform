import type { ToolkitDefinition } from '../types';

export const PROJECTS_TOOLKITS: ToolkitDefinition[] = [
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
      'create_project', 'list_my_projects', 'find_project', 'add_task', 'update_task',
      'add_purchase_item', 'generate_purchase_sheet',
    ],
    quick_starts: [
      {
        label: 'New Project', description: 'Create a project', icon: 'Plus',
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
        label: 'Find a Project', description: 'Look up a project by name', icon: 'Search',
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
        label: 'Add a Task', description: 'Add a task to a project', icon: 'ListPlus',
        prompt: 'Add a task to one of my projects.',
        done: 'I\'ve added that task to the project.',
        run: { tool: 'add_task' },
        autoFields: true,
        form: [
          { key: 'project_name', label: 'Project', placeholder: 'Athens loft renovation', kind: 'text', required: true },
          { key: 'title', label: 'Task', placeholder: 'Order the flooring', kind: 'text', required: true },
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
        label: 'Assess a Project', description: 'Full review — costs credits', icon: 'Gauge',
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
        label: 'What Needs Doing', description: 'Open actions across every project', icon: 'ListChecks',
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
        label: 'Assess the Books', description: 'Full review — costs credits', icon: 'Gauge',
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
        label: 'Assess a Listing', description: 'Full review — costs credits', icon: 'Gauge',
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
        label: 'New Quote', description: 'Create a quote from products', icon: 'Plus',
        prompt: 'Create a quote.',
        done: 'I\'ve created that quote.',
        promptTemplate: 'Create a quote named "{{name}}" with these items: {{items}}',
        run: { tool: 'create_quote' },
        form: [
          { key: 'name', label: 'Quote Name', kind: 'text', placeholder: 'Living room — finishes' },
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
        label: 'Log a Request', description: 'Capture something we cannot price yet', icon: 'Inbox',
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
      { label: 'New Sheet', description: 'Pick any sheet type → guided build', prompt: 'Create a presentation sheet for one of my moodboards.', icon: 'Plus', opensSheetWizard: '' },
      { label: 'Material Board', description: 'Pick products → A3 PDF', prompt: 'Build a material board sheet.', icon: 'Grid3x3', opensSheetWizard: 'material_board' },
      { label: 'Color Palette', description: 'Auto-extract colors from a moodboard', prompt: 'Generate a color palette sheet.', icon: 'Palette', opensSheetWizard: 'color_palette' },
      { label: 'Full Deck', description: 'Multi-page presentation deck', prompt: 'Build a multi-page Full Deck.', icon: 'LayoutTemplate', opensSheetWizard: 'full_deck' },
    ],
  },
];
