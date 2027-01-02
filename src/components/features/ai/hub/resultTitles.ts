export const AGENT_RESULT_TITLES: Record<string, string> = {
  // The capability ledger. Renders through the generic structured card below.
  workspace_capabilities: 'What this workspace can do',
  my_day: 'Your Day',
  business_performance: 'How The Business Is Doing',
  scene_library_result: 'Free Library',
  writer_bench_board: 'Writer Benchmark',
  platform_jobs_board: 'Background Jobs',
  website_quality_board: 'Website Quality',
  ingestion_report: 'Ingestion Corrections',
  quote_road_freight: 'Road Transport',
  ingestion_job: 'Catalogue Ingestion',
  data_import_result: 'Catalogue Import',
  data_export_ready: 'Catalogue Export',
  data_import_history: 'Import History',
  ingestion_review: 'Discovered Products',
  // Construction. All five carry a `run:` quick-start — a deterministic call with NO model turn,
  // so nothing narrates the answer. They shipped emitting only `tool_progress`, which meant the
  // user pressed "How is this job doing?", read the quick-start's cheerful done line and saw no
  // numbers whatsoever. The coverage guard skips `tool_progress` (rightly — it is a status line,
  // not a result), so with no other chunk there was nothing for it to object to.
  construction_cvr: 'Cost Report',
  construction_applications: 'Payment Applications',
  construction_variations: 'Variations',
  construction_tenders: 'Tender Packages',
  construction_bid_analysis: 'Bid Analysis',
  construction_takeoff: 'Drawing Takeoff',
  b2b_company_results: 'Companies found',
  project_report: 'Project Report',
  // Deterministic surface preview (#447): the card draws it in the browser from this chunk.
  visualizer_render: 'Surface Preview',
  // Cross-entity record lookup. The "Find a record" quick-start is a DIRECT run (no model turn),
  // so this card is the only thing that puts the matches on screen.
  record_search_results: 'Records Found',
  document_templates_list: 'Our Document Templates',
  // A question asked of a spreadsheet attachment in the Inbox: the answer, plus the SQL and the
  // rows that produced it, so the reader can check the number rather than trust it.
  inbox_spreadsheet_answer: 'Spreadsheet Answer',
  // Deal pipeline (#311). Every onChunk type a tool emits MUST be here or the output is dropped
  // and the user sees "Done" with no data.
  crm_deals_list: 'Deal Pipeline',
  crm_deal_forecast: 'Weighted Forecast',
  crm_deal_saved: 'Deal Updated',
  crm_deal_documents: 'Deal Documents',
  crm_deal_pipeline_stats: 'Pipeline Analytics',
  crm_leads_list: 'Leads',
  crm_lead_detail: 'Lead',
  crm_lead_saved: 'Lead Updated',
  crm_lead_task_saved: 'Lead Task Saved',
  crm_lead_outreach_scheduled: 'Follow-Ups Scheduled',
  inbox_snippets_list: 'Saved Snippets',
  // Counterparty bank accounts. The "Bank accounts" quick-start is a DIRECT run, so this card is
  // the only thing that puts them on screen; the saved card is how the operator sees what the
  // approval they just gave actually wrote.
  crm_bank_accounts_listed: 'Bank Accounts on File',
  crm_bank_account_saved: 'Bank Account Updated',
  // The platform API fallback. `discover_platform_api` is a DIRECT-run quick-start, so this card
  // is the only thing that puts its matches on screen; the result card is how the user sees what
  // a call they approved actually returned.
  platform_api_matches: 'Platform Capabilities',
  platform_api_result: 'Platform API Result',
  platform_data_matches: 'Figures the platform derives',
  platform_data_result: 'Platform Data',
  // My HR (employee self-service). These MUST be registered: a quick-start with `run` is a
  // deterministic direct tool call that skips the LLM, so there is no narration fallback — an
  // unregistered chunk is dropped and the user just sees "Done — ran manage_my_hr" with no data.
  my_hr_profile: 'My HR Profile',
  my_hr_timeoff: 'My Time Off',
  my_hr_timeoff_requested: 'Time-Off Request Submitted',
  my_hr_documents: 'My HR Documents',
  my_hr_punches: 'My Clock-Ins',
  // B2B — the EU industrial facility register. A direct-run quick-start skips the LLM, so this
  // chunk is the only thing that puts the factories on screen.
  industrial_facilities: 'Factories Found',
  // Price monitoring
  price_tracking_started: 'Price Tracking Started',
  price_summary: 'Competitor Prices',
  // Email marketing
  email_campaigns_list: 'Email Campaigns',
  email_templates_list: 'Email Templates',
  email_campaign_created: 'Draft Campaign Created',
  brand_change_proposed: 'Brand Change Proposed',
  agent_lessons_list: 'What I Have Learned',
  agent_lesson_retired: 'Lesson Retired',
  agent_lesson_saved: 'Lesson Saved',
  email_campaign_sent: 'Campaign Sending',
  email_copy_drafted: 'Email Copy Drafted',
  email_campaign_preflight: 'Pre-Send Check',
  // CRM
  crm_company_created: 'Company Added to CRM',
  crm_contact_created: 'Contact Added to CRM',
  crm_activity_logged: 'Activity Logged',
  crm_duplicates: 'Possible Duplicates',
  crm_merge_preview: 'Merge Preview',
  crm_merged: 'Records Merged',
  crm_kad_results: 'Business Activity Codes (KAD)',
  crm_customer_health: 'Customer Health',
  finance_order_worklist: 'Orders Needing Action',
  // Messaging / WhatsApp
  messaging_channels_list: 'WhatsApp Channels',
  messaging_sent: 'WhatsApp Sent',
  // No `seo_*_card` key belongs here: this map is read FIRST, so listing one shadows
  // SEOGenericCard's branch and the card arrives as a flattened key/value dump. Sixteen
  // were, all sixteen had a branch. Guarded by tests/unit/seoCardCoverage.test.ts.
  // Quotes — the unpriced rung (#341). The priced ones render their own cards.
  quote_request_raised: 'Quote Request Recorded',
  // Contracts
  contracts_list: 'Contracts',
  contract_created: 'Contract Drafted',
  doc_saved: 'Document Saved',
  doc_suggestion_submitted: 'Edit suggested',
  contract_sent: 'Contract Sent for Signature',
  // AI Assessment (#397) — one set of chunks for all three subjects (project / finance /
  // real estate). The reader tools are direct-run quick-starts — no model turn, so there is no
  // prose to fall back on. An unregistered chunk here is a cheerful "done" over a blank screen.
  assessment_report: 'AI assessment',
  assessment_actions: 'Assessment Actions',
  assessment_action_applied: 'Action Added to the Task List',
  // Customer Inbox
  inbox_threads_list: 'Customer Conversations',
  inbox_reply_sent: 'Reply sent',
  // Reviews
  reviews_list: 'Reviews about you',
  review_reply_posted: 'Reply posted',
  // Real Estate
  real_estate_properties: 'Property Listings',
  real_estate_property: 'Property',
  real_estate_leads: 'Property Leads',
  real_estate_listing_created: 'Draft Listing Created',
  real_estate_listing_published: 'Listing Published',
  real_estate_viewing_scheduled: 'Viewing Scheduled',
  real_estate_description_draft: 'AI listing copy',
  real_estate_lettings: 'Lettings',
  real_estate_work_order: 'Maintenance Logged',
  real_estate_sale: 'Sale Completed',
  real_estate_deals: 'Deal Pipeline',
  real_estate_deal: 'Deal',
  real_estate_cma: 'CMA valuation',
  real_estate_investments: 'Investment Portfolio',
  real_estate_portals: 'Buyer Portals',
  real_estate_performance: 'Listing Performance',
  real_estate_links: 'Listing Links',
  real_estate_rent_settlements: 'Rent Received',
  real_estate_commission_splits: 'Commission Splits',
  showroom_scenes: 'Showroom Scenes',
  // Appointments
  appointments_list: 'Upcoming Appointments',
  appointment_scheduled: 'Appointment Scheduled',
  // Finance (read)
  finance_invoices_list: 'Invoices',
  finance_orders_list: 'Orders',
  finance_payments_list: 'Payments',
  customer_balance_result: 'Customer Balance',
  finance_invoice_issued: 'Invoice Issued',
  finance_monthly_pnl: 'Monthly P&L',
  finance_profit_drawdown: 'Profit Drawdown',
  finance_order_profit: 'Order Margin',
  finance_invoice_profit: 'Invoice Margin',
  finance_order_customs: 'Customs Preview',
  finance_buyer_limits: 'Credit Limit',
  finance_party_profit: 'Customer Margin',
  finance_supplier_inbound_orders: 'Orders from Buyers',
  // Finance expenses
  // The myDATA/ΑΑΔΕ expenses FEED — a different and much larger set than `expenses_list`, which
  // is only what we have booked. Both quick-starts are `run:` (no model turn), so an unregistered
  // chunk here is a cheerful "done" over an empty screen.
  mydata_expense_documents: 'myDATA expense documents',
  mydata_expense_suppliers: 'Suppliers Filing Against Us',
  mydata_inbound_status: 'myDATA connection',
  expense_recorded: 'Expense Recorded',
  expenses_list: 'Recent Expenses',
  expense_paid: 'Expense Paid',
  expense_payments: 'Payments on this expense',
  foreign_purchases_to_file: 'Foreign Purchases to File with ΑΑΔΕ',
  expense_document_attachments: 'What this document is attached to',
  // Company assets (shared Finance + HR register)
  company_assets_list: 'Company Assets',
  company_asset_added: 'Asset Added',
  company_asset_assigned: 'Asset Assigned',
  company_asset_returned: 'Asset Returned',
  service_visits_list: 'Service Visits',
  service_visit_charge_saved: 'Visit Charge Saved',
  service_visits_invoiced: 'Draft Invoice Created',
  customer_problem_reports: 'Problems Customers Reported',
  merchandise_list: 'Merchandise',
  supplier_sites_list: 'Suppliers With a B2B Login',
  warranty_programs_list: 'Warranty Programs',
  warranty_terms_ready: 'Warranty Terms',
  warranty_units_list: 'Units and Their Cover',
  warranty_certificate_issued: 'Warranty Certificate Issued',
  // Knowledge-graph tools
  customer_overview_result: 'Customer Overview',
  supplier_overview_result: 'Supplier Overview',
  product_provenance_result: 'Product Provenance',
  product_price_history_result: 'Price History',
  projects_using_product_result: 'Projects using this product',
  products_in_project_result: 'Products in Project',
  products_by_brand_result: 'Products by Brand',
  brand_overview_result: 'Brand Overview',
  related_products_result: 'Related Products',
  find_products_by_spec_result: 'Products by Spec',
  // #337. Registered here or the payload is dropped and the user sees "Done — ran price_my_spec"
  // with no verdict — which on this tool means they cannot tell a real price from "we don't have it".
  spec_pricing_result: 'What that would cost',
  // Website embed. Same rule as above: unregistered, the snippet the merchant is meant to COPY is
  // the payload that gets dropped, and "Done — ran embed_readiness" is worth nothing to anyone.
  embed_readiness_result: 'Ready for your website',
  embed_overview_result: 'Your Website Embed',
  // Purchase sheet
  purchase_sheet_ready: 'Purchase Sheet Ready',
  // Trip / expense cards
  trip_card_created: 'Trip Card Created',
  flight_offers_card: 'Flight Fares',
  travel_itinerary: 'Trips',
  trip_booking_recorded: 'Booking Recorded',
  trip_expense_added: 'Expense Added',
  trip_cards_list: 'Trip Cards',
  trip_card_submitted: 'Trip Card Submitted',
  expense_card_submitted: 'Expense Card Submitted',
  // Job research
  job_search_created: 'Job Search Created',
  job_search_updated: 'Job Search Updated',
  job_searches_list: 'Job Searches',
  job_digest_preview: 'Job Digest Preview',
  // The three READ chunks below are each reachable from a `run:` quick-start ("My flows",
  // "Which job boards?", "Browse the radar"). A direct run has NO model turn, so the
  // "the agent's prose summarizes it" assumption these used to rely on is false: they were
  // logged to console.debug and the user got a bare "Done!" with the data thrown away.
  job_sites_list: 'Job Boards Searched',
  signals_hiring_results: 'Companies Hiring',
  signals_technology_results: 'Companies Using the Technology',
  signals_intent_results: 'Companies in Market',
  company_signals: 'Company Signals',
  signals_list: 'Saved Signals',
  custom_fields_listed: 'Custom Fields',
  custom_field_saved: 'Custom Field Saved',
  custom_field_values: 'Custom Field Values',
  custom_field_values_saved: 'Custom Fields Updated',
  custom_field_matches: 'Records Found',
  custom_field_history: 'Change History',
  custom_field_breakdown: 'Breakdown by Field',
  signal_matches_list: 'Signal Matches',
  signal_saved: 'Signal Saved',
  signal_described_draft: 'Signal Draft',
  flows_list: 'Workspace Flows',
  flow_suggestions: 'Suggested Automations',
  tech_radar_list: 'Tech Radar',
  // Also a `run:` ("Track an entry" pins action:'create'), so also unnarrated. Its `done` copy
  // at least says an entry was added — but the title, cadence and derived schedule it came back
  // with were going to console.debug, so the user could not see WHAT was tracked.
  tech_radar_monitor: 'Tech Radar Entry Tracked',
  // Stock management
  stock_overview: 'Stock Overview',
  stock_items: 'Stock Items',
  stock_low: 'Low Stock',
  stock_movements: 'Stock Movements',
  stock_adjusted: 'Stock Updated',
  stock_reordered: 'Reorder Drafted',
  stock_forecast: 'Resupply Forecast',
  stock_forecast_preview: 'Resupply Preview',
  stock_transferred: 'Stock Transferred',
  stock_pending: 'Pending Intake',
  stock_pending_resolved: 'Intake Resolved',
  stock_project_holds: 'Stock Held for Project',
  receiving_waiting: 'Deliveries Waiting',
  receiving_differences: 'Receiving Differences',
  receiving_uninvoiced_notes: 'Delivery Notes to Invoice',
  receiving_invoice_created: 'Draft Invoice Created',
  sourcing_board: 'Sourcing Board',
  sourcing_suppliers: 'Product Suppliers',
  sourcing_granted_catalog: 'Products you may sell',
  // HR management
  hr_employees: 'Employees',
  hr_overview: 'HR overview',
  hr_on_leave: 'On Leave',
  hr_absence_recorded: 'Absence Recorded',
  hr_employee_added: 'Employee Added',
  // Social management
  social_accounts: 'Social Accounts',
  google_ads_account: 'Google Ads Account',
  google_ads_report: 'Google Ads Report',
  google_ads_audit: 'Google Ads Audit',
  google_ads_drafts: 'Google Ads Campaign Drafts',
  google_ads_draft: 'Google Ads Campaign Draft',
  google_ads_change: 'Google Ads Change',
  social_ads_account: 'Ads Spending and Accounts',
  social_ads_prepared: 'Prepared Ads',
  social_ads_report: 'Social Ads',
  social_ads_change: 'Social Ad Change',
  social_ads_posts: 'Posts to Boost',
  social_ads_results: 'Cost per Enquiry',
  social_ads_competitors: 'Competitor Ads',
  creative_plan: 'Campaign Plan',
  creative_brand_kit: 'Brand',
  creative_plans: 'Campaign Plans',
  creative_video_templates: 'Video Templates',
  creative_video_ideas: 'Video Ideas',
  creative_film_stories: 'Premium Film Stories',
  creative_video_suggestions: 'Waiting for a Video',
  creative_reviews: 'Customer Reviews',
  social_post: 'Social Post',
  social_best_time: 'Best Time to Post',
  social_insights: 'Social Insights',
  social_post_analytics: 'Post Analytics',
  social_content_generated: 'Caption Drafted',
  social_image_descriptions: 'Picture Descriptions',
  social_repurposed: 'Posts Drafted From Article',
  social_audit: 'What Is Working',
  social_week_inputs: 'Planning the Week',
  social_week_planned: 'Week Planned',
  social_repurpose_sources: 'Articles to Repurpose',
  social_image_generated: 'Image Generated',
  social_video_generated: 'Video Generated',
  social_research_posts: 'Researched Posts',
  social_research_decode: 'Post Breakdown',
  social_research_creators: 'Tracked Creators',
  social_experiments: 'A/B Tests',
  social_research_setup: 'Connect Instagram',
  // Quotes
  quotes_list: 'Quotes',
  // Misc
  price_lookup_matches: 'Price Lookup Matches',
  price_proposal: 'Price Proposal',
  price_resolution: 'Price and Calculation Options',
  project_created: 'Project Created',
  // video_generated is intentionally NOT here — it has a dedicated handler that maps it into the
  // rich <video> player card (videoData). Registering it would make the generic card shadow that.
};
