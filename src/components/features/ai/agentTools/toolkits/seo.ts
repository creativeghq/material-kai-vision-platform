import type { ToolkitDefinition } from '../types';

export const SEO_TOOLKITS: ToolkitDefinition[] = [
  {
    id: 'seo-research',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Research',
    description: 'Your own rankings (rank tracker + Search Console), keyword research, SERP audit, URL audit, intent classification — read-only.',
    icon: 'Search',
    tool_ids: [
      // First-party first: the workspace's own rank tracker + Search Console, and every
      // derived report the Websites dashboard already holds (health, crawl, AI visibility…).
      'seo_my_rankings', 'seo_site_report',
      'seo_research_keyword', 'seo_keyword_difficulty', 'seo_keyword_suggestions',
      'seo_search_intent', 'seo_keyword_overview', 'seo_ai_keyword_volume',
      'seo_serp_audit', 'seo_audit_url', 'seo_score_url', 'seo_historical_serps',
      'seo_gsc_striking_distance', 'seo_opportunities', 'seo_gsc_top_movers', 'seo_serp_content_analysis',
      'seo_keyword_ideas', 'seo_related_keywords', 'seo_search_volume', 'seo_ai_overview',
    ],
    quick_starts: [
      {
        label: 'What should I work on?', description: 'One ranked list: quick wins, refreshes, consolidations, pages to add', icon: 'Layers',
        prompt: 'What should I work on next for our website? Rank the opportunities.',
        done: 'Here is what to work on next, ranked, with the reason for each.',
        promptTemplate: 'What should I work on next for our website? Rank the opportunities.',
        run: { tool: 'seo_opportunities' },
        form: [
          { key: 'website_id', label: 'Website', kind: 'website' },
        ],
      },
      {
        label: 'My Rankings', description: 'What your own site ranks for — rank tracker + Search Console', icon: 'Globe',
        prompt: 'Which keywords does my website rank for right now? Use our own rank tracker and Search Console data.',
        done: 'Here is what your site ranks for, from your own tracker and Search Console.',
        promptTemplate: 'Which keywords does my website rank for right now, over the last {{days}} days? Use our own rank tracker and Search Console data.',
        run: { tool: 'seo_my_rankings', coerce: { days: 'number' } },
        form: [
          { key: 'days', label: 'Look-Back Window (Days)', kind: 'number', default: '28' },
        ],
      },
      {
        // autoFields: the `kind` enum (eleven reports) becomes the select, so the picker offers
        // exactly what the tool accepts and nothing hand-mirrored can drift.
        label: 'Site Report', description: 'Health, crawl, Search Console, AI visibility — your own site, first-party', icon: 'BadgeCheck',
        prompt: 'Give me the health report for our own website.',
        done: 'Here is that report on your own site.',
        promptTemplate: 'Give me the {{kind}} report for our own website.',
        run: { tool: 'seo_site_report' },
        autoFields: true,
      },
      {
        label: 'Queries From Buyers', description: 'Search Console queries from people ready to buy, not tracked yet', icon: 'Search',
        prompt: 'Which Search Console queries come from people ready to buy?',
        done: 'These are the queries you do not track yet, buyers first.',
        run: { tool: 'seo_site_report', fixedArgs: { kind: 'search_queries' } },
      },
      {
        label: 'Research a Keyword', description: 'Full SERP + AI Overview snapshot', icon: 'Search',
        prompt: 'Research the keyword "home renovation cost" in the UK. Walk me through the SERP findings.',
        done: 'I\'ve captured the SERP and AI Overview for that keyword.',
        promptTemplate: 'Research the keyword "{{keyword}}" in {{country}}. Walk me through the SERP findings.',
        run: { tool: 'seo_research_keyword', argMap: { country: 'country_code' } },
        form: [
          { key: 'keyword', label: 'Keyword', kind: 'text', required: true, placeholder: 'home renovation cost' },
          { key: 'country', label: 'Market', kind: 'country_code', default: 'GB' },
          { key: 'website_id', label: 'Website', kind: 'website' },
        ],
      },
      {
        label: 'Audit a URL', description: 'Lighthouse + on-page issues', icon: 'BadgeCheck',
        prompt: 'Audit a public URL.',
        done: 'I\'ve audited that page.',
        promptTemplate: 'Audit this URL: {{url}}',
        run: { tool: 'seo_audit_url' },
        form: [
          { key: 'url', label: 'URL to audit', kind: 'text', required: true, placeholder: 'https://example.com/products/product-name' },
        ],
      },
      {
        label: 'Suggest Keywords', description: 'Phrase-match expansion with volume', icon: 'ListChecks',
        prompt: 'Expand a seed phrase into 30 keyword suggestions with volume + competition.',
        done: 'I\'ve expanded that seed into keyword suggestions with volume.',
        promptTemplate: 'Expand the seed phrase "{{seed}}" into {{count}} keyword suggestions with volume + competition.',
        run: { tool: 'seo_keyword_suggestions', argMap: { seed: 'keyword', count: 'limit' }, coerce: { limit: 'number' } },
        form: [
          { key: 'seed', label: 'Seed Phrase', kind: 'text', required: true, placeholder: 'kitchen renovation' },
          { key: 'count', label: 'How many suggestions?', kind: 'number', default: '30' },
        ],
      },
    ],
  },
  {
    id: 'seo-domain',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Domain Intel',
    description: 'Outside estimates for any domain, best for competitors: snapshot, ranked keywords, keyword gap, traffic estimation.',
    icon: 'Globe',
    tool_ids: [
      'seo_domain_snapshot', 'seo_ranked_keywords', 'seo_domain_competitors',
      'seo_keyword_gap', 'seo_traffic_estimation', 'seo_subdomains',
      'seo_relevant_pages', 'seo_categories_for_domain',
      'seo_historical_rank_overview', 'seo_keywords_for_site', 'seo_domain_intersection',
    ],
    quick_starts: [
      {
        label: 'Snapshot a Domain', description: 'Keyword count, page-one rankings, traffic', icon: 'Globe',
        prompt: 'Give me an SEO snapshot for a domain.',
        done: 'I\'ve taken an SEO snapshot of that domain.',
        promptTemplate: 'Give me an SEO snapshot for {{domain}}.',
        run: { tool: 'seo_domain_snapshot' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
        ],
      },
      {
        label: 'Find Content Gaps', description: 'Keywords competitor ranks for that we don\'t', icon: 'Search',
        prompt: 'Find SEO keyword gaps between two domains.',
        done: 'I\'ve found the keywords they rank for and you don\'t.',
        promptTemplate: 'Find SEO keyword gaps where {{competitor}} ranks but {{your_domain}} does not.',
        run: { tool: 'seo_keyword_gap', argMap: { competitor: 'competitor_domain' } },
        form: [
          { key: 'your_domain', label: 'Your Domain', kind: 'text', required: true, placeholder: 'example.com' },
          { key: 'competitor', label: 'Competitor Domain', kind: 'text', required: true, placeholder: 'competitor.com' },
        ],
      },
      {
        label: 'List Ranked Keywords', description: 'What does a domain rank for', icon: 'ListChecks',
        prompt: 'List every keyword a domain currently ranks for, with positions + traffic share.',
        done: 'I\'ve listed what that domain currently ranks for.',
        promptTemplate: 'List every keyword {{domain}} currently ranks for in {{country}}, with positions + traffic share.',
        run: { tool: 'seo_ranked_keywords', argMap: { country: 'country_code' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
          { key: 'country', label: 'Market', kind: 'country_code', default: 'GR' },
        ],
      },
    ],
  },
  {
    id: 'seo-backlinks',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Backlinks',
    description: 'Backlinks summary, anchor texts, referring domains.',
    icon: 'Link2',
    tool_ids: [
      'seo_backlinks_summary', 'seo_backlinks_anchors', 'seo_referring_domains',
      'seo_backlinks_timeseries', 'seo_backlinks_competitors', 'seo_link_prospects',
    ],
    quick_starts: [
      {
        label: 'Link Prospects', description: 'Sites that could link to you, and why', icon: 'Link2',
        prompt: 'Show the sites that could link to my website.',
        done: 'These are the saved prospects. Ask me to find new ones, or to write to one of them.',
        run: { tool: 'seo_link_prospects', fixedArgs: { action: 'list' } },
      },
      {
        label: 'Backlinks Summary', description: 'Total backlinks + referring domains + spam score', icon: 'Link2',
        prompt: 'Pull a backlinks summary for a domain.',
        done: 'I\'ve pulled the backlink profile for that domain.',
        promptTemplate: 'Pull a backlinks summary for {{domain}}.',
        run: { tool: 'seo_backlinks_summary', argMap: { domain: 'target' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
        ],
      },
      {
        label: 'Anchor Texts', description: 'Top anchor patterns', icon: 'Link2',
        prompt: 'List the top anchor texts pointing to a domain.',
        done: 'I\'ve pulled the top anchor texts pointing at that domain.',
        promptTemplate: 'List the top anchor texts pointing to {{domain}}.',
        run: { tool: 'seo_backlinks_anchors', argMap: { domain: 'target' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
        ],
      },
    ],
  },
  {
    id: 'seo-content',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Content & Tech',
    description: 'Sentiment, tech stack, WHOIS, OnPage crawl, LLM mentions.',
    icon: 'FileSearch',
    tool_ids: [
      'seo_content_sentiment', 'seo_domain_technologies', 'seo_domain_whois',
      'seo_site_crawl_start', 'seo_site_crawl_status', 'seo_llm_mentions_search',
      'seo_onpage_issues',
    ],
    quick_starts: [
      {
        label: 'Crawl a Site', description: 'OnPage crawl up to 1000 pages', icon: 'FileSearch',
        prompt: 'Kick off a full OnPage crawl for a domain.',
        done: 'I\'ve started the crawl — findings land as it works through the pages.',
        promptTemplate: 'Kick off a full OnPage crawl for {{domain}} (up to {{max_pages}} pages).',
        run: { tool: 'seo_site_crawl_start', argMap: { domain: 'target' }, coerce: { max_pages: 'number' } },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
          { key: 'max_pages', label: 'Max Pages', kind: 'number', default: '100' },
        ],
      },
      {
        label: 'Tech Stack', description: 'Detect CMS, analytics, frameworks', icon: 'FileSearch',
        prompt: 'Identify the tech stack of a domain.',
        done: 'I\'ve detected what that site is built on.',
        promptTemplate: 'Identify the tech stack of {{domain}}.',
        run: { tool: 'seo_domain_technologies' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
        ],
      },
      {
        label: 'LLM Mentions', description: 'What LLMs cite for a keyword', icon: 'Bot',
        prompt: 'Find what pages LLMs cite when answering questions about a keyword.',
        done: 'I\'ve found what the LLMs cite on that topic.',
        promptTemplate: 'Find what pages LLMs cite when answering questions about "{{keyword}}".',
        run: { tool: 'seo_llm_mentions_search' },
        form: [
          { key: 'keyword', label: 'Keyword / Topic', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
  {
    id: 'seo-multi-engine',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Multi-Engine + Niche',
    description: 'YouTube, Local Pack, Google Trends, Amazon, App keywords, Trustpilot, Pinterest, Reddit.',
    icon: 'Layers',
    tool_ids: [
      'seo_youtube_search', 'seo_local_pack', 'seo_google_trends',
      'seo_amazon_asin', 'seo_app_keywords', 'seo_trustpilot_search',
      'seo_pinterest_search', 'seo_reddit_search',
      'seo_google_maps', 'seo_gbp_info', 'seo_presence_plan', 'seo_map_grid',
    ],
    quick_starts: [
      {
        label: 'Google Maps Positions', description: 'Where your business comes up, point by point', icon: 'MapPin',
        prompt: 'Check where my business comes up on Google Maps for a search.',
        done: 'I\'ve checked the map. It is saved under Website → Keywords → Google Maps.',
        promptTemplate: 'Check where my business comes up on Google Maps for "{{keyword}}".',
        run: { tool: 'seo_map_grid' },
        autoFields: true,
      },
      {
        label: 'YouTube Search', description: 'Top YouTube videos for a keyword', icon: 'Layers',
        prompt: 'Search YouTube for "home renovation cost" — show top videos with view counts.',
        done: 'I\'ve pulled the top YouTube videos for that keyword.',
        promptTemplate: 'Search YouTube for "{{keyword}}" — show the top videos with view counts.',
        run: { tool: 'seo_youtube_search' },
        form: [
          { key: 'keyword', label: 'Keyword', kind: 'text', required: true, placeholder: 'home renovation cost' },
        ],
      },
      {
        label: 'Google Trends', description: 'Interest over time', icon: 'Layers',
        prompt: 'Run Google Trends for up to 5 keywords.',
        done: 'I\'ve pulled the interest over time.',
        promptTemplate: 'Run Google Trends for these keywords: {{keywords}}.',
        run: { tool: 'seo_google_trends', coerce: { keywords: 'lines' } },
        autoFields: true,
        form: [
          { key: 'keywords', label: 'Keywords (up to 5, one per line)', kind: 'tags', required: true, placeholder: 'home renovation\nkitchen design\ninterior design' },
        ],
      },
      {
        // autoFields surfaces the required `store` enum (google_play | app_store) —
        // the tool was in this cluster with no quick-start, so picking a store was
        // only possible by naming it in chat.
        label: 'App-Store Keywords', description: 'Keywords a mobile app ranks for', icon: 'Layers',
        prompt: 'Which keywords does a mobile app rank for?',
        done: 'I\'ve pulled the keywords that app ranks for.',
        run: { tool: 'seo_app_keywords' },
        autoFields: true,
        form: [
          { key: 'app_id', label: 'App ID', kind: 'text', required: true, placeholder: 'com.example.app  ·  id1234567890', help: 'Package name for Google Play, bundle ID for the App Store.' },
        ],
      },
      {
        label: 'Reddit Threads', description: 'Real user discussion + pain points', icon: 'Layers',
        prompt: 'Find Reddit threads discussing a topic.',
        done: 'I\'ve found the Reddit discussion on that topic.',
        promptTemplate: 'Find Reddit threads discussing "{{topic}}".',
        run: { tool: 'seo_reddit_search', argMap: { topic: 'keyword' } },
        form: [
          { key: 'topic', label: 'Topic', kind: 'text', required: true, placeholder: 'best home renovation company' },
        ],
      },
    ],
  },
  {
    id: 'seo-composite',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Composite Audits',
    description: 'Full site review + brand-search audit (multi-section bundles).',
    icon: 'BadgeCheck',
    tool_ids: ['seo_site_review', 'seo_brand_search_audit'],
    quick_starts: [
      {
        label: 'Full Site Review', description: 'Rank + keywords + competitors + backlinks in one call', icon: 'BadgeCheck',
        prompt: 'Run a full site review of a domain.',
        done: 'I\'ve run the full site review.',
        promptTemplate: 'Run a full site review of {{domain}}.',
        run: { tool: 'seo_site_review' },
        form: [
          { key: 'domain', label: 'Domain', kind: 'text', required: true, placeholder: 'example.com' },
        ],
      },
      {
        label: 'Brand SERP Audit', description: 'Knowledge Panel + AI Overview brand mention', icon: 'BadgeCheck',
        prompt: 'Run a brand-search audit for a brand.',
        done: 'I\'ve audited how that brand shows up in search.',
        promptTemplate: 'Run a brand-search audit for "{{brand}}".',
        run: { tool: 'seo_brand_search_audit', argMap: { brand: 'brand_name' } },
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Acme' },
        ],
      },
    ],
  },
  {
    id: 'seo-pages',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Page Review',
    description: 'Review the pages of your own site one at a time: facts, Search Console queries, on-page audit and copy-ready proposals that the crawl verifies.',
    icon: 'FileSearch',
    tool_ids: ['seo_page_review', 'seo_audit_url', 'seo_score_url', 'seo_internal_links'],
    quick_starts: [
      {
        label: 'Internal Links', description: 'Pages nothing links to, or too deep', icon: 'FileSearch',
        prompt: 'Find the pages of my website that no other page links to.',
        done: 'I\'ve counted the links between your pages.',
        run: { tool: 'seo_internal_links' },
      },
      {
        label: 'Review a Page', description: 'Proposed title, description, H1, gaps and links', icon: 'FileSearch',
        prompt: 'Review one page of my website and propose what to change.',
        done: 'I\'ve reviewed the page. The proposals are saved under Website → Site health → Pages.',
        promptTemplate: 'Review the page {{url}} and propose what to change.',
        run: { tool: 'seo_page_review' },
        autoFields: true,
      },
    ],
  },
  {
    // AI-search visibility had no home. `check_llm_visibility` sat in the `mentions`
    // cluster and in none of the nine SEO ones, so somebody doing SEO work never saw
    // the one tool that measures how the brand shows up in AI answers — while three
    // adjacent SEO tools measured pieces of the same question from the other side.
    // This cluster is the question, not the department that owns it. The tools stay
    // in their original clusters too; a toolkit is a view, not ownership.
    id: 'ai-visibility',
    capability: 'marketing.seo',
    name: 'AI Search Visibility',
    description: 'How the brand shows up in AI answers: LLM probes across four models, Google AI Overview presence, what LLMs cite for a keyword, and AI-search keyword volume.',
    icon: 'Bot',
    tool_ids: [
      'check_llm_visibility', 'seo_brand_search_audit',
      'seo_llm_mentions_search', 'seo_ai_keyword_volume', 'propose_brand_change',
    ],
    quick_starts: [
      {
        label: 'Propose a Brand Change',
        description: 'Suggest an edit to positioning or voice; an admin approves it',
        icon: 'Bot',
        prompt: 'I want to propose a change to our brand profile.',
        done: 'Your proposal is saved. Nothing changes until a workspace admin approves it in the brand profile.',
        promptTemplate: 'Propose this change to our brand profile: {{value}}',
        run: { tool: 'propose_brand_change' },
        autoFields: true,
      },
      {
        label: 'Where do AI answers put us?',
        description: 'Share of voice, rank and sentiment across four answer engines',
        icon: 'Bot',
        prompt: 'Show me the LLM visibility snapshot for one of my tracked brands, including how it has moved since the last probe.',
        promptTemplate: 'Show me the LLM visibility snapshot for "{{subject}}", including how it has moved since the last probe.',
        form: [
          { key: 'subject', label: 'Tracked Brand / Subject', kind: 'text', required: true, placeholder: 'Acme' },
        ],
      },
      {
        label: 'Are we in the AI Overview?',
        description: 'Knowledge Panel + Google AI Overview brand mention',
        icon: 'BadgeCheck',
        prompt: 'Run a brand-search audit and tell me whether the brand appears in the Google AI Overview.',
        promptTemplate: 'Run a brand-search audit for "{{brand}}" and tell me whether it appears in the Google AI Overview and its cited references.',
        form: [
          { key: 'brand', label: 'Brand', kind: 'text', required: true, placeholder: 'Acme' },
        ],
      },
      {
        label: 'Who do LLMs cite instead?',
        description: 'The pages answer engines reach for on a topic',
        icon: 'Search',
        prompt: 'Find which pages LLMs cite when answering questions about a topic, so I can see who is winning the citations.',
        promptTemplate: 'Find which pages LLMs cite when answering questions about "{{keyword}}", so I can see who is winning the citations.',
        form: [
          { key: 'keyword', label: 'Keyword / Topic', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
  {
    id: 'seo-article',
    capability: 'marketing.seo',
    moduleSlug: 'seo-toolkit',
    name: 'SEO Article Pipeline',
    description: 'Research → read our pages on the topic → plan → write → editor review → analysis report.',
    icon: 'Newspaper',
    tool_ids: [
      'create_seo_article', 'seo_keyword_research', 'seo_content_analyzer',
    ],
    quick_starts: [
      {
        label: 'Generate Full Article',
        description: 'Research, read our pages on the topic, plan, write, editor review, then an analysis report',
        prompt: 'Generate a complete SEO article.',
        icon: 'Newspaper',
        promptTemplate: 'Call create_seo_article ONCE, and no other SEO tool, to generate a complete SEO article targeting the keyword "{{keyword}}" (website_id: {{website_id}}; market ISO code: {{country}} — if blank, leave language_code and location_code unset so the business\'s own market is used). Pass each text below verbatim as the create_seo_article param of the same name; omit any that is empty.\n\nwriter_notes:\n{{writer_notes}}\n\nmust_cover:\n{{must_cover}}\n\nlink_pages:\n{{link_pages}}',
        form: [
          { key: 'keyword', label: 'Target Keyword', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
          { key: 'country', label: 'Target market (blank = your business country)', kind: 'country_code' },
          { key: 'website_id', label: 'Website', kind: 'website' },
          { key: 'writer_notes', label: 'Angle / Notes for the Writer', kind: 'textarea' },
          { key: 'must_cover', label: 'Must Cover', kind: 'textarea', help: 'One point per line.' },
          { key: 'link_pages', label: 'Pages of Ours to Link (URLs)', kind: 'textarea', help: 'One URL per line.' },
        ],
      },
      {
        label: 'Just Research', description: 'Stop at research stage', icon: 'Search',
        prompt: 'Run only Stage 1 (keyword research).',
        done: 'I\'ve finished the keyword research stage and stopped there.',
        promptTemplate: 'Run only Stage 1 (keyword research) for the seed keyword "{{keyword}}".',
        // `topic` AND `target_keyword` are both required. Mapping the one seed field
        // to `topic` left target_keyword unset, so the call never validated.
        run: { tool: 'seo_keyword_research', argMap: { keyword: 'target_keyword' } },
        form: [
          { key: 'topic', label: 'Topic / Niche', kind: 'text', required: true, placeholder: 'sustainable building materials' },
          { key: 'keyword', label: 'Seed Keyword', kind: 'text', required: true, placeholder: 'recycled concrete aggregates' },
        ],
      },
    ],
  },
];
