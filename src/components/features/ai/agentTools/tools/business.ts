import type { AgentToolEntry } from '../types';

export const BUSINESS_TOOLS: AgentToolEntry[] = [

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
      'Run a fresh LLM probe for the Acme brand',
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
    id: 'google_ads_account', name: 'Google Ads Account', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Which Google Ads account is connected, the daily spending limit, and the location and language lookups a draft needs.',
    examples: ['Is Google Ads connected?', 'Show my campaign drafts'],
  },
  {
    id: 'google_ads_report', name: 'Google Ads Report', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Live cost, clicks, conversions and impression share by campaign, ad group, keyword, ad or search term.',
    examples: ['How did my campaigns do this month?', 'Which search terms cost the most?'],
  },
  {
    id: 'google_ads_audit', name: 'Google Ads Audit', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Checks tracking, wasted spend, blocked keywords, budget and ad quality; each check passes, fails or is reported unknown.',
    examples: ['Audit my Google Ads account'],
  },
  {
    id: 'google_ads_draft_campaign', name: 'Google Ads Campaign Draft', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Writes a Search campaign draft (keywords, ads, budget, targeting) and checks it against Google\'s rules. Nothing reaches Google.',
    examples: ['Draft a search campaign for my best-selling product page'],
  },
  {
    id: 'manage_google_ads', name: 'Google Ads Changes', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Launches a draft paused, enables or pauses campaigns, changes budgets, keywords and negatives. Every change asks for Approve/Decline first.',
    examples: ['Launch that draft', 'Pause the brand campaign', 'Add those search terms as negatives'],
  },

  {
    id: 'social_ads', name: 'Social Ads and Results', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'The daily spending limit for all networks, Facebook, Instagram and TikTok results, cost per enquiry and won orders, posts to boost, and competitor ads.',
    examples: ['How are my Instagram ads doing?', 'What does an enquiry cost me on each network?', 'What is this competitor advertising?'],
  },
  {
    id: 'manage_social_ads', name: 'Social Ad Changes', category: 'Ads',
    moduleSlug: 'google-ads',
    desc: 'Sends a prepared Facebook, Instagram or TikTok ad to your account paused, boosts a post, starts or pauses a campaign, changes its budget. Every change asks for Approve/Decline first.',
    examples: ['Create that Instagram ad, paused', 'Boost my last post', 'Start the campaign', 'Pause my Facebook ads'],
  },

  {
    id: 'manage_creative', name: 'Creative Studio', category: 'Creative Studio',
    moduleSlug: 'creative-studio',
    desc: 'Turns a campaign brief into a plan of captions, images, branded creatives (logo, headline, price on the image) and videos with a credit estimate, then generates it as draft posts once you approve.',
    examples: ['Make a product video with its price for Instagram', 'Plan an Instagram campaign for our new collection', 'Show my campaign plans', 'What is in my brand?'],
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
];
