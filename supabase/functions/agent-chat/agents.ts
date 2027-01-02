/** Every agent and the tools it may use. Prompts live in the database (/admin/ai-configs). */
export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  allowedRoles: string[];
  tools: string[];
}

export const AGENT_CONFIGS: Record<string, AgentConfig> = {
  kai: {
    id: 'kai',
    name: 'JARVIS',
    description: 'Unified material-intelligence orchestrator — search, quotes, catalogs, insights, analytics, SEO, B2B, and design/3D',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      // Core tools (all users)
      'knowledge_base_search', 'read_document_section', 'material_search', 'visual_search', 'analyze_inspiration_url',
      // Cross-entity record lookup — "find Tsatsos", "open the Botguard company". Before this the
      // agent had 171 tools and none of them answered "find the record called X".
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      // Docs module — internal workspace docs FTS. Currently a free tool for all workspaces
      // (the push site has NO entitlement gate); the docs UI is entitlement-gated but the agent tool
      // is not. If Docs becomes a paid/gated module, add an is_workspace_entitled('docs') check at
      // the push site. Tenancy is safe either way: workspaceId is server-derived + the FTS is scoped.
      'search_workspace_docs',
      'manage_docs',
      'document_templates',
      // Calculators (all users; deterministic, free, no upstream API)
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      // CRM roster query — "which businesses have ΚΑΔ X?" + create-from-VAT (all users; workspace-scoped)
      'search_crm_by_kad', 'create_company_from_vat', 'enrich_company_from_aade', 'manage_crm', 'manage_deal', 'manage_leads', 'customer_health',
      // Where we pay a counterparty. A cluster is the unit the picker offers, so an owner of the
      // CRM cluster binds all of it — and this one is why: routed to a specialist that did not
      // list it, "add these bank accounts" had no verb at all.
      'manage_counterparty_bank_account', 'manage_service_visits', 'manage_warranties', 'manage_merchandise', 'manage_supplier_sites',
      // Sub-agent orchestration (admin/owner only — gated at injection time)
      'research_analysis', 'analytics_analysis', 'business_analysis', 'product_analysis',
      // B2B Research (admin/owner only)
      'b2b_company_search', 'b2b_manufacturer_search', 'b2b_research_validate', 'company_website_scrape', 'company_enrichment',
      'company_registry_lookup', 'industrial_facility_search',
      'contact_discovery', 'email_validate', 'save_to_crm',
      // Material scraping — pull products off a supplier page (#347)
      'scrape_materials_from_url', 'suggest_extraction_fields',
      // SEO research card (all users — 0 user credits, internal cron-secret call)
      'seo_research_keyword',
      // SEO toolkit — Wave 1B+ (all users; 0 user credits, internal DataForSEO routing)
      'seo_keyword_difficulty', 'seo_keyword_suggestions', 'seo_search_intent',
      'seo_keyword_overview', 'seo_ai_keyword_volume',
      'seo_serp_audit', 'seo_historical_serps', 'seo_audit_url', 'seo_score_url', 'seo_page_review', 'seo_presence_plan',
      'seo_link_prospects', 'seo_internal_links', 'seo_map_grid',
      // Domain intel
      'seo_domain_snapshot', 'seo_ranked_keywords', 'seo_domain_competitors',
      'seo_keyword_gap', 'seo_traffic_estimation', 'seo_subdomains',
      'seo_relevant_pages', 'seo_categories_for_domain',
      // Backlinks
      'seo_backlinks_summary', 'seo_backlinks_anchors', 'seo_referring_domains',
      // OnPage / site crawl
      'seo_site_crawl_start', 'seo_site_crawl_status',
      // Content + domain analytics
      'seo_content_sentiment', 'seo_domain_technologies', 'seo_domain_whois',
      // AI optimization (LLM mentions native to DataForSEO)
      'seo_llm_mentions_search',
      // Multi-engine SERP
      'seo_youtube_search', 'seo_local_pack',
      // Keywords data — trends
      'seo_google_trends',
      // Niche
      'seo_amazon_asin', 'seo_app_keywords',
      'seo_trustpilot_search', 'seo_pinterest_search', 'seo_reddit_search',
      // Composite audits
      'seo_site_review', 'seo_brand_search_audit',
      // First-party: the workspace's own rank tracker + Google Search Console + every report
      // the Websites dashboard derives (health, crawl, AI visibility, …)
      'seo_my_rankings', 'seo_site_report', 'seo_gsc_striking_distance', 'seo_opportunities', 'seo_gsc_top_movers',
      'seo_serp_content_analysis',
      // Gap-fillers (DataForSEO data GSC can't provide)
      'seo_onpage_issues', 'seo_backlinks_timeseries', 'seo_backlinks_competitors',
      'seo_historical_rank_overview', 'seo_keywords_for_site', 'seo_keyword_ideas',
      'seo_related_keywords', 'seo_search_volume', 'seo_domain_intersection',
      'seo_ai_overview', 'seo_google_maps', 'seo_gbp_info',
      // Escape hatch — admin only
      'seo_dataforseo_call',
      // SEO article pipeline (admin/owner only)
      'create_seo_article', 'seo_keyword_research', 'seo_content_analyzer',
      // Background task dispatch (admin/owner only)
      'workspace_capabilities', 'dispatch_background_task',
      // Price lookup from Pricing KB category (admin/owner only)
      'price_lookup', 'submit_price_proposal', 'set_product_price', 'factory_pricing', 'customer_discounts',
      // Mention monitoring (all users; per-tool credit cost gated inside the tool)
      'track_product_mentions', 'get_mention_summary', 'check_llm_visibility', 'find_negative_mentions',
      'propose_brand_change',
      // Price monitoring (all users; internal flow unmetered → 0 cr)
      'track_product_prices', 'get_price_summary',
      // Email marketing (module + entitlement gated inside the tool; draft-only, 0 cr)
      'manage_email_campaign',
      // Messaging / WhatsApp (module + entitlement gated; send is confirm-gated)
      'manage_messaging',
      // Finance (module + entitlement gated inside the tool; read-only, 0 cr)
      'manage_finance',
      // Contracts & e-signature (module + entitlement gated; send is confirm-gated)
      'manage_contracts',
      // Customer Inbox (module + entitlement gated; customer-facing reply is confirm-gated)
      'manage_inbox',
      'mail_search', 'mail_read', 'mail_attachment', 'mail_book_bill', 'mail_reply', 'mail_update', 'mail_sender_to_crm', 'mail_rules', 'mail_templates',
      // Reviews (module-gated; per-user via RLS; public reply is confirm-gated)
      'manage_reviews',
      'google_ads_account', 'google_ads_report', 'google_ads_audit', 'google_ads_draft_campaign', 'manage_google_ads', 'social_ads', 'manage_social_ads',
      'manage_creative',
      // Appointments / meetings (crm module + entitlement gated; per-user via RLS; 0 cr)
      'manage_appointments',
      'manage_showroom_scenes',
      // Job research (all users; per-tool credit cost gated inside each tool — currently 0 cr)
      'track_job_search', 'list_my_job_searches', 'find_jobs', 'get_job_digest_preview',
      // Admin-gated at the DB level (RLS) — agent tool exposed to all, writes 401 for non-admin
      'manage_job_sites',
      // Signals (#462): hiring / technographics / intent, module-gated inside each tool
      'find_hiring_companies', 'find_companies_using_technology', 'find_companies_in_market', 'company_signals', 'manage_signal', 'describe_signal',
      // Custom fields (#290), module-gated custom-fields inside the tool
      'manage_custom_fields',
      // Flows toolkit (module-gated flows-toolkit + workspace entitlement; workspace-scoped)
      'manage_flows',
      // HR toolkit (module-gated hr + workspace entitlement; owner/admin RBAC enforced in hr-api)
      'manage_hr',
      // Employee HR self-service — for the hr.self persona (no hr.view/hr.manage). Hard-scoped to
      // the caller's own hr_employees row inside hr-api; cannot address another employee.
      'manage_my_hr',
      // Stock toolkit (module-gated stock + workspace entitlement; finance-manager RBAC enforced in stock-api)
      'manage_stock', 'manage_receiving',
      // Real Estate toolkit (module-gated real-estate + workspace entitlement; realestate.* RBAC in real-estate-api)
      'manage_real_estate',
      // Sourcing / fulfillment (RPC-gated — resolve=member, create_po=finance-manager; 0 cr)
      'source_product', 'create_purchase_order', 'send_purchase_order',
      // Presentation catalogs (admin/owner only — gated at injection time)
      'create_catalog', 'attach_catalog_pdfs', 'extract_from_catalog_pdfs',
      'translate_pdf_to_catalog', 'add_material_to_catalog', 'find_image_for_material',
      'adjust_catalog_pricing', 'generate_catalog_pdf', 'publish_catalog',
      // The open web (all users; metered per call — search settles on real tokens + the search
      // surcharge, fetch is one Firecrawl unit). JARVIS is the agent people actually reach, and
      // it had no way to look anything up outside the workspace: the platform's only web reach
      // was sealed inside the B2B company search, which returns company rows or nothing.
      'web_search', 'web_fetch', 'web_research_validate',
      // Project Workspace (all users; 0 cr — DB-only)
      'create_project', 'list_my_projects', 'find_project', 'add_task', 'update_task',
      'project_cvr', 'project_applications', 'list_variations', 'tender_status',
      'tender_bid_analysis', 'drawing_takeoff',
      'add_purchase_item', 'generate_purchase_sheet',
      // AI Assessment — all three subjects on the generalist. Each `assess_*` is gated on its own
      // paid module and is the only paid tool of its trio; the readers cost nothing.
      'assess_project', 'get_project_assessment',
      'assess_finance', 'get_finance_assessment',
      'assess_property', 'get_property_assessment',
      'list_assessment_actions', 'apply_assessment_action',
      // Quotes (all users; 0 cr — creates real quotes + branded PDF, opens on canvas)
      'create_quote', 'generate_quote_pdf', 'list_my_quotes', 'raise_quote_request', 'convert_quote_to_order', 'quote_road_freight', 'add_quote_amendment',
      // Generation / design (so JARVIS handles 3D renders and lighting inline —
      // no "switch to another agent". Interior-designer remains the specialist.)
      // generate_gemini + virtual_staging are instantiated by the `generate_3d` branch
      // in registerTools; listing them here is what makes the toolkit filter and
      // load_toolkit agree with what the agent can actually call.
      'generate_3d', 'generate_gemini', 'virtual_staging', 'apply_lighting_preset',
      'visualize_on_surface', 'manage_scenes', 'scene_library', 'generate_presentation_sheet', 'manage_client_view', 'save_to_moodboard',
      // The read half of the generation kit. Unlisted and unclustered until 2026-08-26, so an
      // agent could start a render and had no way to report whether it had finished.
      'check_generation_status',
      // Ops diagnostics — service health, Sentry errors for a job, raw job/chunk/product counts.
      // `needsOps` / `needsDb` gate on this list AND on isAdmin at injection, so a non-admin
      // never receives them. Listed by NO agent before now, which is why the comment beside
      // `needsOps` says the branch was "dead in both directions": the module never loaded and
      // the tools were never bound.
      'checkServerHealth', 'querySentry', 'queryDatabase', 'ingestion_report', 'ingest_catalog', 'import_catalog_data',
      'generate_video',
      // Trip cards / sales expenses (all users; 0 cr — DB-only)
      'create_trip_card', 'add_trip_expense', 'list_trip_cards', 'submit_trip_card',
      // Travel (#398): fares only, never a booking; free allowance or the workspace's own key
      'search_flights', 'add_flight_to_trip_card', 'list_my_trips', 'record_trip_booking',
      // Business operating expenses → categorized supplier bill (Payables/AP + P&L); 0 cr
      'record_expense', 'list_recent_expenses', 'pay_expense', 'get_expense_payments', 'pay_bill_via_revolut', 'attach_expense_document', 'file_foreign_purchase',
      // The myDATA/ΑΑΔΕ expenses feed itself — a much larger set than what we have booked.
      'list_mydata_expenses',
      // Company assets register (vehicles/phones/cards/laptops) shared with Finance + HR; 0 cr — DB-only
      'manage_company_assets',
      // Tech Radar (Pepper's background brain — research-scored improvement ideas; internal = 0 cr)
      'review_solution', 'track_tech_radar', 'list_tech_radar', 'update_finding',
      'field_review_queue', 'field_review_apply',
      'ops_cases', 'ask_stark', 'ask_veritas', 'server_maintenance_status', 'request_server_maintenance', 'writer_bench', 'platform_jobs', 'website_quality',
      // Knowledge-graph traversal (all users; 0 cr — DB-only RPC reads over existing relational edges).
      // supplier_overview carries finance data and is admin/owner-gated at injection time.
      'product_provenance', 'product_price_history', 'projects_using_product',
      'products_in_project', 'customer_overview', 'supplier_overview',
      'products_by_brand', 'brand_overview', 'related_products', 'find_products_by_spec',
      // price_my_spec was bound by registerTools but listed by NO agent, and both binding paths
      // gate on this list — the startup pass on config.tools, and load_toolkit via
      // agentFullToolIds. So the tool existed, appeared in the knowledge_graph cluster, passed
      // coverage (its factory IS called) and could never be reached by anyone (#341).
      'price_my_spec',
      // The website embed (#321/#258/#337). Every other half of that program already had an agent
      // path — price_my_spec calls the widget's own RPC, raise_quote_request writes the widget's
      // own row — while nothing could tell a merchant the widget EXISTS. It was reachable only
      // from the API documentation page, which is why it has never carried a real page.
      'embed_readiness', 'embed_overview',
    ],
  },
  demo: {
    id: 'demo',
    name: 'Demo Agent',
    description: 'Platform showcase',
    allowedRoles: ['admin', 'owner'],
    tools: [],
  },
  'interior-designer': {
    id: 'interior-designer',
    name: 'Interior Designer Agent',
    description: 'AI-powered interior design with spatial analysis and material matching',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'knowledge_base_search', 'read_document_section', 'visual_search',
      'material_search', 'generate_3d', 'generate_gemini', 'virtual_staging', 'analyze_inspiration_url',
      // Vision starts renders, so Vision has to be able to ask whether one finished. It was
      // ALREADY receiving this tool — the push site fired on `generate_3d` and named no id, so it
      // slipped past the toolkit filter and the audience clamp, both of which read this list.
      // Declared here and gated there: the list is the boundary, and now it says what is true.
      'check_generation_status',
      // An `alwaysOn` catalog cluster is advertised on every agent, but THIS list is the binding.
      // The orchestrator routes silently, so a gap here loses the tool mid-turn.
      'web_search', 'web_fetch', 'web_research_validate',
      // Core record search (see Pepper's note): every specialist the router can pick gets it.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      // The platform's own API, for work no dedicated tool covers. Every specialist the router
      // can pick gets it, for the same reason they all get find_records: which capability is
      // missing is not predictable per agent, and an agent that can only apologise for a gap
      // is the failure this closes.
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      // Calculators (all users; deterministic, free, no upstream API)
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      // Image-driven post-processing tools (require an existing room image in the conversation)
      'apply_lighting_preset', 'generate_video',
      // Deterministic surface preview: exact product, exact format, no credits (#447).
      'visualize_on_surface',
      'manage_scenes', 'scene_library',
      // Presentation sheets (all users; per-sheet credit cost gated inside the tool)
      'generate_presentation_sheet', 'manage_client_view', 'save_to_moodboard',
      // Project Workspace — interior designers benefit most from the container
      'create_project', 'list_my_projects', 'find_project', 'add_task', 'update_task',
      'project_cvr', 'project_applications', 'list_variations', 'tender_status',
      'tender_bid_analysis', 'drawing_takeoff',
      'add_purchase_item', 'generate_purchase_sheet',
      // AI Assessment — the project subject only. Vision runs engagements; the books are Trinity's.
      'assess_project', 'get_project_assessment', 'list_assessment_actions', 'apply_assessment_action',
      // The ENDING. Vision is the agent a customer describes a room to, and it could take them all
      // the way to a specification and then had no way to price it or record it — so the only
      // available ending was a plausible number it invented, which is the single failure the
      // design-to-quote skill exists to prevent. Both tools are already bound for kai/erp; this
      // lists them for the agent whose whole conversation leads here.
      'price_my_spec', 'raise_quote_request',
    ],
    // generate_3d triggers async generation and returns job ID immediately
    // material_search is only injected when user message contains keywords like "find materials"
  },
  // Baxter: the real-estate specialist. Every tool self-gates on the real-estate
  // module + entitlement, so binding is safe even for workspaces without the module.
  'property-advisor': {
    id: 'property-advisor',
    name: 'Baxter',
    description: 'Real-estate advisor — listings, valuations, viewings, offers, buyer/seller matching',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'visual_search',
      'manage_real_estate',
      'web_search', 'web_fetch', 'web_research_validate',
      // Core record search (see Pepper's note): every specialist the router can pick gets it.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      // The platform's own API, for work no dedicated tool covers. Every specialist the router
      // can pick gets it, for the same reason they all get find_records: which capability is
      // missing is not predictable per agent, and an agent that can only apologise for a gap
      // is the failure this closes.
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      // CRM + appointments help work leads and book viewings
      'search_crm_by_kad', 'manage_appointments',
      // core search + calculators (all users)
      'knowledge_base_search', 'read_document_section', 'material_search', 'analyze_inspiration_url',
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      // AI Assessment — the real-estate subject. Baxter is the agent that would be asked "why is
      // this listing not moving", and this is the tool that answers it from the data.
      'assess_property', 'get_property_assessment', 'list_assessment_actions', 'apply_assessment_action',
    ],
    // systemPrompt loaded from the database (prompts.category = 'property-advisor')
  },
  // ── Agent Fabric specialists — curated views over the proven tool
  // catalog, each with its own persona (prompts.category = slug). JARVIS
  // (orchestrator) routes to these; users can also pick them directly. Every
  // tool id below already exists on the generalist, so binding is regression-safe.
  'product-business': {
    id: 'product-business', // Pepper
    name: 'Pepper',
    description: 'Product & business — catalogs, B2B research, product knowledge-graph, tech radar, job research',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      'knowledge_base_search', 'read_document_section', 'material_search', 'visual_search', 'analyze_inspiration_url',
      'create_catalog', 'attach_catalog_pdfs', 'extract_from_catalog_pdfs', 'translate_pdf_to_catalog',
      'add_material_to_catalog', 'find_image_for_material', 'adjust_catalog_pricing', 'generate_catalog_pdf', 'publish_catalog',
      'b2b_company_search', 'b2b_manufacturer_search', 'b2b_research_validate', 'company_website_scrape', 'company_enrichment', 'company_registry_lookup',
      'industrial_facility_search', 'contact_discovery', 'email_validate', 'save_to_crm',
      'scrape_materials_from_url', 'suggest_extraction_fields',
      // The open web. Pepper is the agent people bring competitor, brand and distribution
      // questions to, and until 2026-08-25 it could reach a URL only through the company
      // profiler — so "list this competitor's brands and say who represents each in Greece"
      // had no path through the tool set at all.
      'web_search', 'web_fetch', 'web_research_validate',
      'product_provenance', 'product_price_history', 'products_by_brand', 'brand_overview',
      'related_products', 'find_products_by_spec', 'products_in_project', 'projects_using_product',
      // The account half of the same cluster. Pepper owns knowledge-graph and bound 8 of its 12,
      // so "Search by ΚΑΔ" — a question about companies, which is Pepper's whole subject — was
      // offered and refused. `supplier_overview` stays admin-gated at its push site.
      'customer_overview', 'supplier_overview', 'price_my_spec', 'search_crm_by_kad',
      // Record search is in the always-on core cluster, and only KAI and Trinity bound it. The
      // router sends "find the record called X" here too — and Pepper, with four lookups that
      // each need an id, answered "no record named Tsatsos exists" for a person KAI finds in three
      // places (golden case records.find, 2026-09-05). A confident wrong answer from a missing binding.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      // The platform's own API, for work no dedicated tool covers. Every specialist the router
      // can pick gets it, for the same reason they all get find_records: which capability is
      // missing is not predictable per agent, and an agent that can only apologise for a gap
      // is the failure this closes.
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      // sub-agents is four analysis agents and Pepper held two. An owner binds the cluster.
      'research_analysis', 'analytics_analysis',
      'review_solution', 'track_tech_radar', 'list_tech_radar', 'update_finding',
      'field_review_queue', 'field_review_apply',
      'track_job_search', 'list_my_job_searches', 'find_jobs', 'get_job_digest_preview', 'manage_job_sites',
      'find_hiring_companies', 'find_companies_using_technology', 'find_companies_in_market', 'company_signals', 'manage_signal', 'describe_signal',
      'price_lookup', 'submit_price_proposal', 'set_product_price', 'factory_pricing', 'customer_discounts', 'product_analysis', 'business_analysis', 'dispatch_background_task',
      // Price monitoring + CRM-from-VAT (Pepper is the product/business agent)
      'track_product_prices', 'get_price_summary', 'create_company_from_vat', 'enrich_company_from_aade', 'manage_crm', 'manage_deal', 'manage_leads', 'customer_health',
      // Pepper is a declared OWNER of the crm cluster, and a cluster is the unit the picker
      // offers — bind all of it or the quick-start answers "not available for this agent".
      'manage_counterparty_bank_account', 'manage_service_visits', 'manage_warranties', 'manage_merchandise', 'manage_supplier_sites',
    ],
  },
  marketing: {
    id: 'marketing', // Edith
    name: 'Edith',
    description: 'Marketing, SEO & reputation — keyword/SERP research, audits, content, brand & LLM-visibility monitoring',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'visual_search',
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      'knowledge_base_search', 'read_document_section', 'material_search', 'analyze_inspiration_url',
      'seo_research_keyword', 'seo_keyword_difficulty', 'seo_keyword_suggestions', 'seo_search_intent',
      'seo_keyword_overview', 'seo_ai_keyword_volume', 'seo_serp_audit', 'seo_historical_serps', 'seo_audit_url', 'seo_score_url', 'seo_page_review', 'seo_presence_plan',
      'seo_link_prospects', 'seo_internal_links', 'seo_map_grid',
      'seo_domain_snapshot', 'seo_ranked_keywords', 'seo_domain_competitors', 'seo_keyword_gap',
      'seo_traffic_estimation', 'seo_subdomains', 'seo_relevant_pages', 'seo_categories_for_domain',
      'seo_backlinks_summary', 'seo_backlinks_anchors', 'seo_referring_domains',
      'seo_site_crawl_start', 'seo_site_crawl_status', 'seo_content_sentiment', 'seo_domain_technologies',
      'seo_domain_whois', 'seo_llm_mentions_search', 'seo_youtube_search', 'seo_local_pack', 'seo_google_trends',
      'seo_amazon_asin', 'seo_app_keywords', 'seo_trustpilot_search', 'seo_pinterest_search', 'seo_reddit_search',
      'seo_site_review', 'seo_brand_search_audit', 'seo_dataforseo_call',
      'seo_my_rankings', 'seo_site_report', 'seo_gsc_striking_distance', 'seo_opportunities', 'seo_gsc_top_movers',
      'seo_serp_content_analysis',
      // Core record search (see Pepper's note): every specialist the router can pick gets it.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      // The platform's own API, for work no dedicated tool covers. Every specialist the router
      // can pick gets it, for the same reason they all get find_records: which capability is
      // missing is not predictable per agent, and an agent that can only apologise for a gap
      // is the failure this closes.
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      'seo_onpage_issues', 'seo_backlinks_timeseries', 'seo_backlinks_competitors',
      'seo_historical_rank_overview', 'seo_keywords_for_site', 'seo_keyword_ideas',
      'seo_related_keywords', 'seo_search_volume', 'seo_domain_intersection',
      'seo_ai_overview', 'seo_google_maps', 'seo_gbp_info',
      'create_seo_article', 'seo_keyword_research', 'seo_content_analyzer',
      'track_product_mentions', 'get_mention_summary', 'check_llm_visibility', 'find_negative_mentions',
      // Same cluster, other half: Edith held research + analytics and was offered
      // "Business breakdown", which runs a tool she did not have.
      'research_analysis', 'analytics_analysis', 'business_analysis', 'product_analysis',
      // The open web. Every SEO tool here answers about a domain from an index; none of them can
      // read the page. A competitor content question needs both.
      'web_search', 'web_fetch', 'web_research_validate',
      // Email marketing — compose drafts + confirm-gated send (Edith is the marketing agent)
      'manage_email_campaign',
      'propose_brand_change',
      'google_ads_account', 'google_ads_report', 'google_ads_audit', 'google_ads_draft_campaign', 'manage_google_ads', 'social_ads', 'manage_social_ads',
      'manage_creative',
    ],
  },
  erp: {
    id: 'erp', // Trinity
    name: 'Trinity',
    description: 'Finance & quotes — build client quotes + branded PDFs, customer/supplier overviews, price history',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'visual_search', 'analyze_inspiration_url',
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      'knowledge_base_search', 'read_document_section', 'material_search',
      'web_search', 'web_fetch', 'web_research_validate',
      // Trinity quotes and invoices, so it must be able to FIND one by number or customer name.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      'manage_custom_fields',
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      'create_quote', 'generate_quote_pdf', 'list_my_quotes', 'raise_quote_request', 'convert_quote_to_order', 'quote_road_freight', 'add_quote_amendment',
      // The verdict half of the same flow: Trinity quotes, so Trinity must be able to find out
      // whether there is a price to quote before it says one out loud.
      'price_my_spec',
      // Same flow, one step further out: after quoting a spec, the useful next sentence is often
      // "your customers could have done that themselves on your website".
      'embed_readiness', 'embed_overview',
      'customer_overview', 'supplier_overview', 'product_price_history',
      'products_in_project', 'projects_using_product', 'price_lookup', 'submit_price_proposal', 'set_product_price', 'factory_pricing', 'customer_discounts',
      // The rest of the knowledge-graph cluster. Trinity was DECLARED an owner of it while
      // binding half — so "Product provenance", "Brand overview" and "Search by ΚΑΔ" were
      // offered on Trinity and answered "not available for this agent". A cluster is the unit
      // the picker offers, so an owner binds all of it or is not an owner.
      'product_provenance', 'products_by_brand', 'brand_overview',
      'related_products', 'find_products_by_spec', 'search_crm_by_kad',
      // Same for the projects cluster: an agent that can create a project and cannot put a task
      // on it is offering "Add a task" it cannot run. Purchases are money, which is Trinity's.
      'create_project', 'list_my_projects', 'find_project',
      'project_cvr', 'project_applications', 'list_variations', 'tender_status',
      'tender_bid_analysis', 'drawing_takeoff',
      'add_task', 'update_task', 'add_purchase_item', 'generate_purchase_sheet',
      // AI Assessment — Trinity owns the books, so it gets the finance subject as well as the
      // project one. `assess_*` is paid; the readers are DB-only.
      'assess_project', 'get_project_assessment',
      'assess_finance', 'get_finance_assessment',
      'list_assessment_actions', 'apply_assessment_action',
      // Finance reads + confirm-gated invoice issue (Trinity is the finance agent)
      'manage_finance',
      // Business operating expenses → categorized supplier bill (Payables/AP + P&L)
      'record_expense', 'list_recent_expenses', 'pay_expense', 'get_expense_payments', 'pay_bill_via_revolut', 'attach_expense_document', 'file_foreign_purchase',
      // The myDATA/ΑΑΔΕ expenses feed itself — a much larger set than what we have booked.
      'list_mydata_expenses',
      // Contracts & e-signature (finance/legal domain)
      'manage_contracts',
      // Where the money goes. Trinity pays expenses and reads supplier overviews, so the account
      // a supplier is paid INTO is its business; the write half is confirm-gated in the tool.
      'manage_counterparty_bank_account',
      // Stock toolkit (module-gated + finance-manager RBAC in stock-api, which is Trinity's
      // audience). Bound to kai alone while no blurb named stock, so the router never found it.
      'manage_stock', 'manage_receiving',
    ],
  },
  'social-media': {
    id: 'social-media', // Hermes
    name: 'Hermes',
    description: 'Social media — publish/schedule posts and read analytics across connected accounts',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [
      'material_search', 'visual_search', 'analyze_inspiration_url',
      'calculate_heat_pump_sizing', 'calculate_heating_cost_comparison', 'open_product_lab', 'calculate_interior_design_cost', 'calculate_tile_quantity', 'calculate_kitchen_cost',
      'plan_tile_installation', 'estimate_project_plan',
      'knowledge_base_search', 'read_document_section',
      'web_search', 'web_fetch', 'web_research_validate',
      // Core record search (see Pepper's note): every specialist the router can pick gets it.
      'find_records', 'my_day', 'business_performance',
      'my_agent_lessons',
      // The platform's own API, for work no dedicated tool covers. Every specialist the router
      // can pick gets it, for the same reason they all get find_records: which capability is
      // missing is not predictable per agent, and an agent that can only apologise for a gap
      // is the failure this closes.
      'discover_platform_api', 'call_platform_api',
      'discover_platform_data', 'call_platform_rpc',
      'manage_social', 'find_viral_posts', 'decode_social_post', 'track_social_creator', 'social_ab_test', 'propose_brand_change',
      // Hermes is the comms agent — also handles WhatsApp messaging (send is confirm-gated)
      'manage_messaging',
      // …and the customer Inbox — list conversations + reply (customer-facing reply is confirm-gated)
      'manage_inbox',
      'mail_search', 'mail_read', 'mail_attachment', 'mail_book_bill', 'mail_reply', 'mail_update', 'mail_sender_to_crm', 'mail_rules', 'mail_templates',
      // …and professional reviews — list + public reply (reply is confirm-gated)
      'manage_reviews',
    ],
  },

  // Legacy aliases — old frontends sending 'search', 'insights', or 'seo' route to KAI
  search: {
    id: 'kai',
    name: 'KAI Agent',
    description: 'Legacy alias → KAI',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [],
  },
  // insights/seo resolve to the OPEN `kai` agent (id:'kai'), so their allowedRoles must mirror
  // kai's — a narrower ['admin','owner'] gate here enforced nothing (a member simply sent
  // agentId:'kai' for the identical capability set) while spuriously 403-ing a legacy member-role
  // frontend that still sends 'insights'/'seo'. Kept honest = same open roles as kai.
  insights: {
    id: 'kai',
    name: 'KAI Agent',
    description: 'Legacy alias → KAI',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [],
  },
  seo: {
    id: 'kai',
    name: 'KAI Agent',
    description: 'Legacy alias → KAI',
    allowedRoles: ['viewer', 'member', 'admin', 'owner'],
    tools: [],
  },
};
