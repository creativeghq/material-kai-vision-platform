import type { ToolkitDefinition } from '../types';

export const OFFICE_TOOLKITS: ToolkitDefinition[] = [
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
      { label: 'Send for Signature', description: 'Send a draft contract to sign', prompt: 'Send a draft contract for e-signature — help me pick which one.', icon: 'Send' },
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
        label: 'Open Conversations', description: 'List recent customer threads', icon: 'ListChecks',
        prompt: 'Show my open customer conversations.',
        done: 'I\'ve pulled up your open customer conversations.',
        run: { tool: 'manage_inbox', fixedArgs: { action: 'list' } },
      },
      // Replying needs a thread_id only the list above can supply.
      { label: 'Reply to a Thread', description: 'Draft and send a customer reply', prompt: 'Help me reply to a customer conversation.', icon: 'Send' },
      // A question needs a thread_id too, and the question itself; the model asks for both.
      {
        label: 'Ask a Spreadsheet They Sent', description: 'Question a price list or order sheet from a conversation', icon: 'ListChecks',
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
        label: 'Find an Email', description: 'Search the Inbox (and Gmail)', icon: 'Search',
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
      { label: 'Book an Emailed Invoice', description: 'Invoice attachment → supplier bill → payment', icon: 'Receipt', prompt: 'Find the latest invoice emailed to us, book it as a supplier bill and prepare the payment.' },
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
      { label: 'Reply to a Review', description: 'Draft and post a public reply', prompt: 'Help me reply to a review about me.', icon: 'Send' },
    ],
  },
  {
    id: 'google-ads',
    capability: 'marketing.seo',
    name: 'Ads',
    description: 'Run Google, Facebook, Instagram and TikTok ads from your own accounts under one daily spending limit: see what each enquiry cost, boost posts, look at competitor ads, and start anything only after you approve.',
    icon: 'Megaphone',
    moduleSlug: 'google-ads',
    tool_ids: ['google_ads_account', 'google_ads_report', 'google_ads_audit', 'google_ads_draft_campaign', 'manage_google_ads', 'social_ads', 'manage_social_ads'],
    quick_starts: [
      {
        label: 'Account Status', description: 'Which Google account is connected', icon: 'BadgeCheck',
        prompt: 'Is my Google Ads account connected?',
        done: 'Here is your Google Ads connection.',
        run: { tool: 'google_ads_account', fixedArgs: { action: 'status' } },
      },
      {
        label: 'Spending Limit and Live Ads', description: 'Your daily limit and what is live now on each network', icon: 'Gauge',
        prompt: 'What is my daily ad spending limit and what is live now?',
        done: 'Here is your limit and what is live now.',
        run: { tool: 'social_ads', fixedArgs: { action: 'status' } },
      },
      {
        label: 'Facebook and Instagram Results', description: 'Cost, impressions and clicks by campaign', icon: 'BarChart3',
        prompt: 'Show how my Facebook and Instagram ads performed over the last 30 days.',
        done: 'Here are your Facebook and Instagram campaigns.',
        run: { tool: 'social_ads', fixedArgs: { action: 'campaigns', days: 30 } },
      },
      {
        label: 'Cost per Enquiry', description: 'Every network side by side, and which campaigns led to orders', icon: 'BarChart3',
        prompt: 'What did each enquiry cost on every ad network, and which campaigns led to orders?',
        done: 'Here is what each network cost and brought.',
        run: { tool: 'social_ads', fixedArgs: { action: 'results', days: 90 } },
      },
      {
        label: 'Competitor Ads', description: 'What a company or product advertises on Facebook and Instagram', icon: 'Search',
        prompt: 'Show me the ads a competitor runs on Facebook and Instagram.',
        done: 'Here are the ads I found.',
        run: { tool: 'social_ads', fixedArgs: { action: 'competitors' } },
        form: [{ key: 'query', label: 'Company or Product', kind: 'text', required: true, placeholder: 'A company name or a product' }],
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
        label: 'Draft a Campaign', description: 'A Search campaign built from your own pages and search data', icon: 'Pencil',
        prompt: 'Draft a Google Ads search campaign for me.',
        promptTemplate: 'Draft a Google Ads Search campaign for: {{goal}}. Daily budget {{budget}}. Check the connection first, use my site\'s own search queries and landing pages for the keywords and URLs, save it as a draft and show me every problem. Do not launch it.',
        form: [
          { key: 'goal', label: 'What Should It Sell?', kind: 'text', required: true, placeholder: 'Our main product range, Athens' },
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
        label: 'Plan a Campaign', description: 'Captions, images and video from one brief', icon: 'Sparkles',
        prompt: 'Plan a marketing campaign for me.',
        promptTemplate: 'Plan a campaign: {{goal}}. Channels: {{channels}}. Price or offer to show: {{price}}. Video: {{video}}. Check my brand first, put my brand on every image as a branded creative, propose the plan with its credit estimate, and wait for my approval before generating anything.',
        form: [
          { key: 'goal', label: 'What Should It Promote?', kind: 'text', required: true, placeholder: 'Our new collection' },
          { key: 'channels', label: 'Channels', kind: 'text', required: true, placeholder: 'Instagram and Facebook' },
          { key: 'price', label: 'Price or Offer', kind: 'text', required: false, placeholder: 'From €24.90/m², until 31 December' },
          { key: 'video', label: 'Include Video?', kind: 'text', required: false, placeholder: 'One short reel' },
        ],
      },
      {
        label: 'Plan an Ad Campaign', description: 'Ads for Google, Facebook, Instagram and TikTok from one brief', icon: 'Megaphone',
        prompt: 'Plan an ad campaign for me.',
        promptTemplate: 'Plan paid ads for: {{goal}}. Networks: {{networks}}. Where: {{places}}. Daily budget: {{budget}}. Load the ad-campaign-planner skill and follow it. Check my brand and the landing page first, give me different ideas to choose from, then save the drafts with their credit estimate. Generate and launch nothing yet.',
        form: [
          { key: 'goal', label: 'What Should It Sell?', kind: 'text', required: true, placeholder: 'Our new collection' },
          { key: 'networks', label: 'Networks', kind: 'text', required: false, placeholder: 'Instagram and Google, or let us advise' },
          { key: 'places', label: 'Where', kind: 'text', required: true, placeholder: 'Athens, Greece' },
          { key: 'budget', label: 'Daily Budget', kind: 'text', required: false, placeholder: '20' },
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
        label: 'Make a Product Video', description: 'A finished video from your own photos', icon: 'Video',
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
        label: 'Make a Premium Film', description: 'Several scenes, two or three really filmed from your photos, with a script you approve first', icon: 'Clapperboard',
        prompt: 'Make a premium film for social media.',
        promptTemplate: 'Make a premium {{channel}} film about: {{subject}}. What it should prove or explain: {{headline}}. Voice-over: {{voice}}. Find it in our products or projects, run film_kit on it, choose the story that suits it and show me the script scene by scene, using only confirmed facts. When I agree with the script, propose the plan with its credit estimate and wait for my approval.',
        form: [
          { key: 'subject', label: 'Product or Project', kind: 'text', required: true, placeholder: 'Its name or code' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
          { key: 'headline', label: 'What to Prove or Explain', kind: 'text', required: false, placeholder: 'It is safe when wet' },
          { key: 'voice', label: 'Voice-Over', kind: 'text', required: false, placeholder: 'Yes, in Greek, a warm voice' },
        ],
      },
      {
        label: 'Make an Offer or News Video', description: 'A sale, last pieces, an opening or an event', icon: 'Megaphone',
        prompt: 'Make a short offer or announcement video.',
        promptTemplate: 'Make a short {{channel}} video that announces: {{news}}. Until or on: {{date}}. Read the offer video templates (video_templates, category offer), pick the best fit, use only what I told you, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'news', label: 'Offer or News', kind: 'text', required: true, placeholder: 'Last pieces of a product, or a new showroom' },
          { key: 'date', label: 'Date', kind: 'text', required: false, placeholder: '31 January' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Answer a Question in a Video', description: 'One tip or customer question, explained', icon: 'MessageCircleQuestion',
        prompt: 'Make a short video that answers a customer question.',
        promptTemplate: 'Make a short {{channel}} video that answers: {{question}}. Check the answer in our knowledge base or product data first and tell me the source. Read the tip video templates (video_templates, category teach), pick the best fit, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'question', label: 'Question or Tip', kind: 'text', required: true, placeholder: 'Can this product be used outdoors?' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Make a Company Video', description: 'Holidays, new year, anniversary, team, story, address or delivery', icon: 'Building2',
        prompt: 'Make a short video about our company.',
        promptTemplate: 'Make a short {{channel}} video for our company: {{what}}. Read the company video templates (video_templates, category company), pick the best fit, ask me for the names, years, address or photos it needs, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'what', label: 'What Is It For?', kind: 'text', required: true, placeholder: 'New year wishes, or how to find our showroom' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Add Captions to My Clip', description: 'What you say, written on the clip you filmed', icon: 'Captions',
        prompt: 'Put captions on a clip I filmed.',
        promptTemplate: 'Make a {{channel}} video from the clip I filmed: {{clip}}. Use the clip-captions video template with that clip, open with this headline: {{headline}}, propose the plan with its credit estimate, and wait for my approval.',
        form: [
          { key: 'clip', label: 'Your Clip', kind: 'clip', required: true, help: 'MP4 or MOV, 6 to 30 seconds, up to 100 MB.' },
          { key: 'headline', label: 'Headline', kind: 'text', required: true, placeholder: 'How we finish a job' },
          { key: 'channel', label: 'Channel', kind: 'text', required: true, placeholder: 'Instagram' },
        ],
      },
      {
        label: 'Make a Review Video', description: 'A real customer review on your photo', icon: 'Star',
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
        label: 'This Week', description: 'Upcoming Appointments', icon: 'CalendarDays',
        prompt: 'What appointments do I have coming up this week?',
        done: 'I\'ve pulled up your appointments for the next 7 days.',
        run: { tool: 'manage_appointments', fixedArgs: { action: 'list', days: 7 } },
      },
      {
        label: 'Schedule One', description: 'Book a new appointment', icon: 'CalendarPlus',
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
        label: 'New Listing', description: 'Create a property listing', icon: 'Plus',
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
        label: 'Find Leads', description: 'Buyers matching your listings', icon: 'Users',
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
      { label: 'Source a Product', description: 'Find a supplier', prompt: 'Help me source a product from a supplier.', icon: 'Search' },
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
      { label: 'New Trip Card', description: 'Start a trip expense card', prompt: 'Start a new trip expense card for me.', icon: 'Plus' },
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
        label: 'Find a Flight', description: 'Fares for a route and dates', icon: 'Plane',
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
    tool_ids: ['record_expense', 'list_recent_expenses', 'pay_expense', 'get_expense_payments', 'list_mydata_expenses', 'pay_bill_via_revolut', 'attach_expense_document', 'file_foreign_purchase'],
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
      {
        label: 'Not Filed with ΑΑΔΕ', description: 'Foreign purchases waiting for you', icon: 'Landmark',
        prompt: 'Which purchases from abroad have we not filed with ΑΑΔΕ yet?',
        done: 'These purchases from abroad are not filed with ΑΑΔΕ yet.',
        run: { tool: 'file_foreign_purchase', fixedArgs: { action: 'list' } },
      },
      { label: 'Attach a Document', description: 'Link it to orders and payments', prompt: 'Show me what a received supplier document is attached to, and what it could be attached to. Ask me which document.', icon: 'Inbox' },
      { label: 'Pay an Expense', description: 'Settle a supplier bill', prompt: 'I want to pay an expense — show me what is unpaid.', icon: 'Banknote' },
      { label: 'Record an Expense', description: 'Log a business cost', prompt: 'Record a business expense — I\'ll give you the details.', icon: 'Plus' },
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
        label: 'List Assets', description: 'Company assets & holders', icon: 'ListChecks',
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
        label: 'Add an Asset', description: 'Register a company asset', icon: 'Plus',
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
];
