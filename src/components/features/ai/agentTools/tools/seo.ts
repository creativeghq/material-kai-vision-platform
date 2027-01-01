import type { AgentToolEntry } from '../types';

export const SEO_TOOLS: AgentToolEntry[] = [

  // ── SEO research (all users; 0 user credits) ──────────────────────
  {
    id: 'seo_research_keyword', name: 'SEO Research', category: 'SEO Research',
    desc: 'Full SERP research for one keyword: AI Overview, featured snippet, top organic, PAA, related searches, video carousel, knowledge graph state.',
    examples: [
      'Research the keyword "home renovation cost" in the UK',
      'What does Google show for "recycled concrete aggregates"?',
      'Audit "Acme" — include a domain snapshot for example.com',
    ],
  },
  {
    id: 'seo_keyword_difficulty', name: 'Keyword Difficulty', category: 'SEO Research',
    desc: 'Bulk-score SEO ranking difficulty (0–100) for up to 1000 keywords in one call.',
    examples: [
      'What\'s the SEO difficulty of these 50 keywords I have in mind?',
    ],
  },
  {
    id: 'seo_keyword_suggestions', name: 'Keyword Suggestions', category: 'SEO Research',
    desc: 'Phrase-match keyword expansion. Returns up to 1000 keywords containing the seed phrase, with volume + competition.',
    examples: [
      'Expand "kitchen renovation" — give me 50 suggestions with volume',
    ],
  },
  {
    id: 'seo_search_intent', name: 'Search Intent', category: 'SEO Research',
    desc: 'Bulk-classify keyword intent (informational / navigational / commercial / transactional).',
    examples: [
      'Classify the intent for these 30 keywords',
    ],
  },
  {
    id: 'seo_keyword_overview', name: 'Keyword Overview', category: 'SEO Research',
    desc: 'Single-call keyword overview: volume, KD, intent, CPC, monthly searches history. Bulk up to 700 keywords.',
    examples: [
      'Give me a full overview for these 20 keywords',
    ],
  },
  {
    id: 'seo_serp_audit', name: 'SERP Audit', category: 'SEO Research',
    desc: 'Fetch the raw, complete Google SERP for a keyword — every block type (organic, PAA, AI Overview, featured snippet, video, news, KG, paid, shopping).',
    examples: [
      'Pull the full SERP for "buy furniture online"',
    ],
  },
  {
    id: 'seo_serp_content_analysis', name: 'Ranking Page Ranges', category: 'SEO Research',
    credits: 0,
    desc: 'What the pages that rank for a keyword look like: word count, headings, images and tables as ranges, the terms most of them use and the questions they answer. Read from research already run.',
    examples: [
      'How long are the pages that rank for home renovation?',
      'Which terms do the ranking pages for bathroom renovation all use?',
    ],
  },
  {
    id: 'seo_score_url', name: 'Page Score', category: 'SEO Research',
    credits: 1,
    desc: 'Score a page that is already live — the same 23-category content analysis and AI-citation (GEO) score we run on our own drafts. Plan-dependent checks are skipped and listed, because a live page has no article plan.',
    examples: [
      'Score https://example.com/products/category',
      'How good is https://example.com/guide for the keyword home renovation cost',
    ],
  },
  {
    id: 'seo_link_prospects', name: 'Link Prospects', category: 'SEO Research',
    desc: 'Sites that could link to your website and do not yet, with the reason and a drafted message. You send it. Saved under Website → Authority.',
    examples: ['Who could link to our website?', 'Write to the first link prospect'],
  },
  {
    id: 'seo_internal_links', name: 'Internal Links', category: 'SEO Research',
    desc: 'Pages of your website that no other page links to, or that sit more than three clicks from the homepage. Free. Saved under Website → Site Health.',
    examples: ['Which of our pages have no links to them?'],
  },
  {
    id: 'seo_map_grid', name: 'Google Maps Positions', category: 'SEO Research',
    desc: 'Where your business comes up on Google Maps for one search, asked from points around it. Saved under Website → Keywords.',
    examples: ['Where do we come up on Google Maps for "bathroom showroom"?'],
  },
  {
    id: 'seo_presence_plan', name: 'Presence Plan', category: 'SEO Research',
    desc: 'Where the brand shows up on YouTube, Reddit, Pinterest and Trustpilot for the site\'s top queries, and what to do on each: threads to answer, videos to make, a profile to claim. Saved under Website → AI Citations.',
    examples: [
      'Where are we on YouTube, Reddit and Trustpilot?',
      'Build a presence plan for our website',
    ],
  },
  {
    id: 'seo_page_review', name: 'Page Review', category: 'SEO Research',
    credits: 10,
    desc: 'Review one page of your own website: what the crawl read, what Google shows it for and its on-page audit, then a proposed title, meta description, H1, content gaps and internal links. Saved on the page; the next crawl marks a proposal applied when it sees it live.',
    examples: [
      'Review https://example.com/products/category',
      'What should I change on our main category page?',
    ],
  },
  {
    id: 'seo_audit_url', name: 'URL Audit', category: 'SEO Research',
    desc: 'Audit any public URL — Lighthouse (perf / a11y / best-practices / SEO scores) + on-page issues + content parsing. Works on competitor pages too.',
    examples: [
      'Audit https://example.com/products/product-name',
      'Lighthouse audit https://competitor.com',
    ],
  },

  // ── SEO domain intel ──────────────────────────────────────────────
  {
    id: 'seo_domain_snapshot', name: 'Domain Snapshot', category: 'SEO Domain',
    desc: 'Domain-level SEO snapshot: rank, organic ranking-keyword count, est. monthly traffic, referring domains, total backlinks.',
    examples: [
      'What\'s the SEO snapshot for example.com?',
    ],
  },
  {
    id: 'seo_ranked_keywords', name: 'Ranked Keywords', category: 'SEO Domain',
    desc: 'Every keyword the domain currently ranks for — with rank position, volume, and estimated traffic share.',
    examples: [
      'What does example.com rank for in Greece?',
    ],
  },
  {
    id: 'seo_domain_competitors', name: 'Domain Competitors', category: 'SEO Domain',
    desc: 'Top organic competitors for a domain — domains ranking on the same keyword set.',
    examples: [
      'Who competes with example.com?',
    ],
  },
  {
    id: 'seo_keyword_gap', name: 'Keyword Gap', category: 'SEO Domain',
    desc: 'Keywords where COMPETITOR ranks but YOU do not — pure content-gap delta. Highest-leverage tool for finding what to write next.',
    examples: [
      'Find keyword gaps between example.com and competitor.com',
    ],
  },
  {
    id: 'seo_traffic_estimation', name: 'Traffic Estimation', category: 'SEO Domain',
    desc: 'Bulk-estimate monthly organic + paid traffic for up to 1000 domains in one call.',
    examples: [
      'Estimate monthly traffic for these 5 brand domains',
    ],
  },
  {
    id: 'seo_subdomains', name: 'Subdomains', category: 'SEO Domain',
    desc: 'List indexed subdomains of a target domain with their organic-ranking metrics.',
    examples: [
      'Show me all subdomains of shopify.com',
    ],
  },
  {
    id: 'seo_relevant_pages', name: 'Top Pages', category: 'SEO Domain',
    desc: 'Top-ranking pages of a domain by traffic share. Use to identify which page templates perform best.',
    examples: [
      'What are the top-traffic pages on example.com?',
    ],
  },
  {
    id: 'seo_categories_for_domain', name: 'Domain Categories', category: 'SEO Domain',
    desc: 'What Google Ads categories the algorithm associates with a domain.',
    examples: [
      'What categories does Google associate with example.com?',
    ],
  },

  // ── SEO backlinks ─────────────────────────────────────────────────
  {
    id: 'seo_backlinks_summary', name: 'Backlinks Summary', category: 'SEO Backlinks',
    desc: 'Backlinks overview: total backlinks, referring domains + TLDs, anchors, spam score, trust flow.',
    examples: [
      'Backlinks summary for example.com',
    ],
  },
  {
    id: 'seo_backlinks_anchors', name: 'Anchor Texts', category: 'SEO Backlinks',
    desc: 'Top anchor texts pointing to a domain. Reveals brand-mention vs over-optimised patterns.',
    examples: [
      'Top anchor texts pointing to example.com',
    ],
  },
  {
    id: 'seo_referring_domains', name: 'Referring Domains', category: 'SEO Backlinks',
    desc: 'List domains linking to a target. Use for backlink-profile analysis.',
    examples: [
      'List the domains linking to example.com',
    ],
  },

  // ── SEO OnPage / site crawl ───────────────────────────────────────
  {
    id: 'seo_site_crawl_start', name: 'Site Crawl Start', category: 'SEO OnPage',
    desc: 'Kick off a full DataForSEO OnPage crawl of a domain (up to 1000 pages). Returns task_id immediately.',
    examples: [
      'Crawl example.com (up to 100 pages)',
    ],
  },
  {
    id: 'seo_site_crawl_status', name: 'Site Crawl Status', category: 'SEO OnPage',
    desc: 'Poll a running site-crawl by task_id. Returns crawl_progress, page metrics, broken links, redirect chains, duplicate titles.',
    examples: [
      'Check the status of crawl task abc-123',
    ],
  },

  // ── SEO content + analytics ───────────────────────────────────────
  {
    id: 'seo_content_sentiment', name: 'Content Sentiment', category: 'SEO Content',
    desc: 'Sentiment distribution across all open-web mentions of a keyword.',
    examples: [
      'What\'s the sentiment around "Acme" on the open web?',
    ],
  },
  {
    id: 'seo_domain_technologies', name: 'Tech Stack', category: 'SEO Content',
    desc: 'Tech stack identification — CMS, analytics, CDN, JS frameworks, e-commerce platform, marketing tools.',
    examples: [
      'What tech stack does example.com use?',
    ],
  },
  {
    id: 'seo_domain_whois', name: 'Domain WHOIS', category: 'SEO Content',
    desc: 'Domain WHOIS data + age + registrar.',
    examples: [
      'Show WHOIS for example.com',
    ],
  },
  {
    id: 'seo_historical_serps', name: 'Historical SERPs', category: 'SEO Content',
    desc: 'Historical SERP snapshots for a keyword. Track how positions changed over time.',
    examples: [
      'Show historical SERPs for "home renovation" between 2025-01 and 2025-12',
    ],
  },
  {
    id: 'seo_ai_keyword_volume', name: 'AI Search Volume', category: 'SEO Content',
    desc: 'LLM-search keyword volume — how often a query is asked of AI engines (different from Google Ads volume).',
    examples: [
      'AI search volume for these 20 keywords',
    ],
  },

  // ── SEO multi-engine ──────────────────────────────────────────────
  {
    id: 'seo_llm_mentions_search', name: 'LLM Mentions', category: 'SEO Multi-Engine',
    desc: 'DataForSEO native LLM-mention search. Pages and domains LLMs cite when answering questions about a keyword.',
    examples: [
      'What pages do LLMs cite for "recycled concrete aggregates"?',
    ],
  },
  {
    id: 'seo_youtube_search', name: 'YouTube Search', category: 'SEO Multi-Engine',
    desc: 'YouTube organic search — top videos for a keyword with view counts, channel, duration.',
    examples: [
      'YouTube search for "home renovation cost"',
    ],
  },
  {
    id: 'seo_local_pack', name: 'Local Pack', category: 'SEO Multi-Engine',
    desc: 'Google Maps 3-pack for a keyword in a specific country. Use for local SEO research.',
    examples: [
      'Local pack for "furniture shop in Athens"',
    ],
  },
  {
    id: 'seo_google_trends', name: 'Google Trends', category: 'SEO Multi-Engine',
    desc: 'Google Trends interest-over-time + regional breakdown for up to 5 keywords.',
    examples: [
      'Google Trends for "home renovation" over the past 12 months',
    ],
  },

  // ── SEO niche ─────────────────────────────────────────────────────
  {
    id: 'seo_amazon_asin', name: 'Amazon ASIN', category: 'SEO Niche',
    desc: 'Amazon SEO — list every keyword an ASIN ranks for, with rank and volume.',
    examples: [
      'What does ASIN B07ZPKBL9V rank for on Amazon?',
    ],
  },
  {
    id: 'seo_app_keywords', name: 'App Keywords', category: 'SEO Niche',
    desc: 'Mobile-app SEO — keywords a Google Play / Apple App Store app ranks for.',
    examples: [
      'ASO keywords for app com.figma.figma on Google Play',
    ],
  },
  {
    id: 'seo_trustpilot_search', name: 'Trustpilot Search', category: 'SEO Niche',
    desc: 'Find Trustpilot business listings with ratings + review counts.',
    examples: [
      'Trustpilot listings for "Acme"',
    ],
  },
  {
    id: 'seo_pinterest_search', name: 'Pinterest Search', category: 'SEO Niche',
    desc: 'Pinterest pin/board search for a keyword. Surfaces visual-trend signal.',
    examples: [
      'Pinterest search for "Mediterranean kitchen"',
    ],
  },
  {
    id: 'seo_reddit_search', name: 'Reddit Search', category: 'SEO Niche',
    desc: 'Reddit thread search for a keyword. Surfaces real user discussion + pain points.',
    examples: [
      'Reddit threads about "best home renovation company"',
    ],
  },

  // ── SEO composite audits ──────────────────────────────────────────
  {
    id: 'seo_site_review', name: 'Site Review', category: 'SEO Composite',
    desc: 'Multi-section domain audit: rank overview + top ranking keywords + competitors + backlinks summary + top anchors. ONE tool call.',
    examples: [
      'Run a full site review of example.com',
    ],
  },
  {
    id: 'seo_brand_search_audit', name: 'Brand Search Audit', category: 'SEO Composite',
    desc: 'SERP audit for "{brand}" query. Surfaces Knowledge Panel, AI Overview brand mention, organic listings, paid bids on own brand.',
    examples: [
      'Run a brand-search audit for "Acme"',
    ],
  },
];
