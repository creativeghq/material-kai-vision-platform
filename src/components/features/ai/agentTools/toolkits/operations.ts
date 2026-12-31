import type { ToolkitDefinition } from '../types';

export const OPERATIONS_TOOLKITS: ToolkitDefinition[] = [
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
          { key: 'item', label: 'Item Name or SKU', kind: 'text', required: true, placeholder: 'Product name' },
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
          { key: 'item', label: 'Item Name or SKU', kind: 'text', required: true, placeholder: 'Product name or SKU-001' },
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
          { key: 'product', label: 'Product Name or SKU', kind: 'text', required: true, placeholder: 'Product name or SKU-001' },
        ],
      },
      {
        label: 'Brand Overview', description: 'Everything about one brand', icon: 'Building2',
        prompt: 'Give me an overview of a brand.',
        done: 'I\'ve pulled together everything on that brand.',
        promptTemplate: 'Give me a brand overview for "{{brand}}".',
        run: { tool: 'brand_overview', argMap: { brand: 'brand_name' } },
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Acme' },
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
];
