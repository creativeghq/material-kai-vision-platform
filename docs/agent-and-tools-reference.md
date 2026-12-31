# Agents & Tools Reference

Single source of truth: [`src/components/features/ai/agentTools/`](../src/components/features/ai/agentTools/) (tools in `tools/`, toolkits in `toolkits/`), read through `agentToolsCatalog.ts`.

## Architecture: agents → toolkits → tools

The catalog has three layers:

1. **Tools** (`KAI_TOOLS`, `INTERIOR_DESIGNER_TOOLS`) — individual capabilities (~60 total). Each tool has `id`, `name`, `desc`, `category`, `adminOnly`, `moduleSlug`, `credits`, `examples[]`, optional `workflowOf` + `workflowStep` for multi-step bundles.
2. **Agents** (`AGENTS`) — the chat roster (JARVIS orchestrator + specialists). Each owns a subset of tools.
3. **Toolkits** (`TOOLKITS`) — the cluster layer. Bundles related tool_ids with a name, icon, description, optional `adminOnly` / `moduleSlug` / `alwaysOn`, and **`quick_starts`** (1-4 starter prompts that fire workflows). This is what the user actually sees in the discovery UI.

Helpers exposed from the catalog:
- `getAccessibleAgents(role)` / `getAccessibleToolkits(role, enabledModules)` — RBAC + module filters
- `resolveToolkitsToTools(toolkitIds[])` — flatten N toolkit IDs to deduped tool IDs
- `findTool(id)` / `findToolkitsForTool(id)` — lookups
- `getToolkitOwnerAgents(toolkit)` — derives which agents host a toolkit's tools (auto-switch source)
- `toolkitTokenEstimate(toolkit)` — ~250 tokens per tool, rough total
- `ALWAYS_ON_TOOLKIT_IDS` — toolkit IDs the user can't disable

## How users discover & use tools — TWO modals on `/agent-hub`

| Modal | Button | Purpose |
|---|---|---|
| **PromptBuilderModal** | ✨ Sparkles in toolbar | Discovery + click-to-fire. Toolkit-cluster cards with quick-starts. Click a starter → modal closes, agent auto-switches if needed, prompt is set + auto-sent. Search across toolkit names, descriptions, tool ids, quick-start labels. |
| **ToolkitPickerModal** | 🔧 Wrench in toolbar | Selection / restriction. Toggle which toolkits the agent has loaded for the next message. Always-on `core` is locked. Footer shows live ~tokens/turn estimate. |

Both share the same `agentToolsCatalog.ts`.

## Agents

The picker offers JARVIS (orchestrator, default), Vision, Pepper, Edith, Baxter, Trinity, Hermes and
Demo (admin); Stark and Veritas appear disabled ("Coming soon") because they run only as Agent Ops
sub-agents. The roster, server ids and routing rules are in
[agent-system.md](agent-system.md#agent-types). **Legacy aliases** (`search`, `insights`, `seo`)
resolve server-side to `kai`.

## Calculator, signals and operator toolkits

| Toolkit id | Name | Gate | Tools |
|---|---|---|---|
| `calculators` | Calculators | always on; offered on Trinity, Vision, Baxter | `calculate_heat_pump_sizing`, `calculate_heating_cost_comparison`, `calculate_interior_design_cost`, `calculate_kitchen_cost`, `calculate_tile_quantity` (tiles and m² from a size and an area, no product needed), `plan_tile_installation` (boxes from room sizes or a project's floor-plan rooms, via the quote-line derivation), `estimate_project_plan` (renovation priced off the live price lists) — all 0 credits |
| `signals-hiring` / `signals-technographics` / `signals-intent` | Hiring / Technology / Intent Signals | module of the same slug | `find_hiring_companies`, `find_companies_using_technology`, `find_companies_in_market`, `company_signals`, `manage_signal` (delete needs `confirm`) |
| `signals-described` | Described Signals | module `signals-described` | `describe_signal` (draft + test, save only with the shown rules) |
| `catalog-ingestion` | Catalogue Ingestion | `adminOnly`; MIVAA accepts a catalogue import only from the platform operator | `ingest_catalog` (start, status, review, approve, embed, resume, merge/drop/wipe, apply an edition, job rules, maker-site enrichment), `ingestion_report` (what the pipeline corrected, degraded or left for a decision), `import_catalog_data` (XML feed, CSV, exports) |
| `field-registry` | Field Registry | `adminOnly`, platform operator | `field_review_queue`, `field_review_apply` (returns counts plus every refusal) |
| `ops-desk` | Agent Ops | `adminOnly`, platform operator | `ops_cases`, `ask_stark`, `ask_veritas`, `server_maintenance_status`, `request_server_maintenance` — see [admin-headquarters.md](admin-headquarters.md#agent-ops-adminagent-ops) |

The **Core** toolkit carries the **Identify a Material** quick-start: a form asks for the photo (and,
optionally, which part of it), attaches it and sends one ordinary turn that `visual_search` answers.
`/recognition` redirects to `/agent-hub?capability=visual-search`, which opens it; the old Material
Recognition page is gone. A quick-start can name its submit button with `submitLabel` ("Identify").

**Generation chain.** Scene Studio / 3D-room tools (`manage_scenes` render/create-from-drawing/share
walkthrough, `manage_client_view`, `save_to_moodboard`) are bound on `kai` so a routed turn keeps
them, and every generated result is a source for the next generator (see
[agent-system.md](agent-system.md#multimodal-input-and-generation-chaining)). Sharing a walkthrough or
a client view asks for approval on a card first.

## JARVIS tool inventory (by category)

Each tool has: `name` · `id` · `desc` · `adminOnly` flag · optional `moduleSlug` (gates on `public.modules.enabled`) · optional `credits` cost · 1-3 starter prompts.

### Search (all users, 0 credits)

- `knowledge_base_search` — Search platform KB documents
- `material_search` — 7-vector fusion catalog search
- `visual_search` — Image-based catalog search (image required)
- `analyze_inspiration_url` — Scrape webpage → design tokens → match catalog (1 credit, Firecrawl)

**All three search tools rerank their own results** through `_shared/rerank.ts` before returning
them (Voyage `rerank-3-lite` by default; `SEARCH_RERANK_PROVIDER=claude`, or a caller asking for explanations, uses `claude-haiku-5-5` with the prompt at `/admin/ai-configs`, `prompts.category='ai_rerank'`). Vector
search returns candidates scored *per embedding aspect*; reranking is what fuses them into one
ordering. It is inert below 2 candidates — no model call, no cost — and every failure path returns
the source order unchanged, so it can never make search worse. Turn it off platform-wide with
`SEARCH_RERANK_ENABLED=false`. The `ai-rerank` edge function is the same logic for callers outside
the agent runtime.

### Mentions (all users, module-gated `mention-monitoring`)

- `track_product_mentions` — Start/stop monitoring on a product
- `get_mention_summary` — 7d/30d snapshot
- `check_llm_visibility` — Share-of-voice across Haiku/GPT-4o-mini/Gemini Flash/Sonar (2 cr cached, 15 cr force_run)
- `find_negative_mentions` — Reputation triage feed

### SEO Research (all users, 0 user credits)

`seo_research_keyword`, `seo_keyword_difficulty`, `seo_keyword_suggestions`, `seo_search_intent`, `seo_keyword_overview`, `seo_serp_audit`, `seo_audit_url`

### SEO Domain (all users, 0 user credits)

`seo_domain_snapshot`, `seo_ranked_keywords`, `seo_domain_competitors`, `seo_keyword_gap`, `seo_traffic_estimation`, `seo_subdomains`, `seo_relevant_pages`, `seo_categories_for_domain`

### SEO Backlinks (all users, 0 user credits)

`seo_backlinks_summary`, `seo_backlinks_anchors`, `seo_referring_domains`

### SEO OnPage (all users, 0 user credits)

`seo_site_crawl_start`, `seo_site_crawl_status`

### SEO Content / Domain analytics (all users, 0 user credits)

`seo_content_sentiment`, `seo_domain_technologies`, `seo_domain_whois`, `seo_historical_serps`, `seo_ai_keyword_volume`

### SEO Multi-Engine (all users, 0 user credits)

`seo_llm_mentions_search`, `seo_youtube_search`, `seo_local_pack`, `seo_google_trends`

### SEO Niche (all users, 0 user credits)

`seo_amazon_asin`, `seo_app_keywords`, `seo_trustpilot_search`, `seo_pinterest_search`, `seo_reddit_search`

### SEO Composite (all users, 0 user credits)

- `seo_site_review` — domain rank + ranked keywords + competitors + backlinks summary + anchors in ONE call
- `seo_brand_search_audit` — Knowledge Panel + AI Overview + organic listings + paid bids on the brand name

### Sub-Agents (admin/owner only)

- `research_analysis` — deep-research sub-agent
- `analytics_analysis` — analytics sub-agent
- `business_analysis` — business sub-agent
- `product_analysis` — product sub-agent

### Web Research (all users, `alwaysOn`)

Toolkit `web-research`. **Both halves are present on purpose**: `web_search` finds a URL, `web_fetch`
reads it. An agent with only the first learns that a page exists and cannot open it — which is what
sent it inventing workarounds (Wayback CDX, the WordPress REST API, `site:` queries) for tools it did
not have.

- `web_search` — search the open web with sources. `max_searches` is the depth dial (default 6, up to 15). Returns a `validation_id`.
- `web_fetch` — read any page in full.
- `web_research_validate` — **the second-source lane (#394)**. Pass the `validation_id` a prior `web_search` returned; it asks the SAME question of a different provider (QwenCloud, with its own search index) and compares the two.

**Three rungs, and depth is the second one — not a second provider:**

| Rung | What it is |
|---|---|
| normal | one provider, 6 searches — right for the single-answer lookups that are most of `web_search`'s traffic |
| deep | one provider, up to 15 — **already exists** as `max_searches`. Searching harder helps every question at a fraction of a second provider's cost, so a normal/pro split on DEPTH would have re-invented what we have |
| second-source | two providers, sources compared |

A second provider confirming that Greek VAT is 24% is not "pro", it is paying twice for an answer one
search already had. What it buys is a different search **index**, and that only matters for coverage
questions — *find me all of X* — not lookups. The tool description says so, so the model routes on it.

**What is compared, and what deliberately is not.** Not the prose: two paragraphs cannot be scored
objectively, and an LLM judge would report which model WRITES better, not which one FOUND more — the
subjective trap the approach exists to avoid. The **sources** are compared instead: which hosts each
cited, how many resolve, where they overlap. **Distinct hosts, not URLs** — five pages from one site
is one perspective. This is weaker than the b2b lane's company-domain check and the code says so out
loud: a live source proves the citation is real, not that the claim it supports is true.

Same shape as the b2b lane: `web_search` records its own run cheaply (it has already been paid for)
and returns the `validation_id`; `web_research_validate` completes the pair. Re-running the incumbent
inside the validation would pay twice to learn nothing new about it. A null `validation_id` means the
pair could not be recorded and validation is unavailable for that run — stated, not silently absent.

### B2B Research (admin/owner only)

- `b2b_manufacturer_search` — find manufacturers via web search (Anthropic `web_search_20250305`, `claude-opus-5-5` at `effort:low` — pinned, see [agent-system.md](agent-system.md#b2b-research-system))
- `company_website_scrape` — Firecrawl a company website
- `company_enrichment` — Apollo.io company data
- `contact_discovery` — find + verify decision-maker emails
- `email_validate` — ZeroBounce
- `save_to_crm` — persist to CRM

### SEO Article Pipeline (admin/owner only)

- `create_seo_article` — the ONLY way to write an article: keyword research → reading our own pages on the topic → plan → write → editor review → analysis report, 30 cr, async. Optional `writer_notes` / `must_cover` / `link_pages` are folded into the brief by the tool
- `seo_keyword_research` — standalone keyword research, 18 cr
- `seo_content_analyzer` — scores an article and lists issues; never rewrites it

### Generation / Sheets (all users)

- `generate_presentation_sheet` — A3 moodboard sheet PDFs (per-sheet credit cost gated inside)

### Admin

- `dispatch_background_task` — async long task dispatch (admin)
- `price_lookup` — pricing KB lookup (admin)
- `seo_dataforseo_call` — escape-hatch DataForSEO endpoint (admin)

## Interior Designer tools

- `material_search`, `analyze_inspiration_url`
- `generate_3d` — Replicate/Gemini 3D render (async)
- `apply_lighting_preset` — re-render under different lighting (image required)
- `generate_presentation_sheet`
- `seo_research_keyword`

## Saved searches — what's actually available

**Important**: The platform's `saved_searches` table is for **material/product searches**. It has **no frontend reader at all** — `SaveSearchModal`, `SavedSearchesPanel` and the `EnhancedRAGInterface` that was their only caller have since been deleted from `src/`, so what used to be an unmounted component is now an absent one.

**Where users save a search today**:

- **Nowhere.** The table is live, RLS-scoped and written by nothing; saving a material search is not reachable from the UI. Treat `saved_searches` as an unbuilt feature with a schema, not a wired one.

**SEO research history** is a separate concern, lives in the `seo_research_runs` table, and is exposed via:

- **`/admin/seo` → Keyword Research tab** — full history with star/unstar, search-by-subject filter, delete. This IS the user-facing "saved SEO searches" surface.
- Every chat-driven SEO research call persists into this table automatically (when wired through `seo-toolkit-research` edge function).

## What's mounted where (the truth)

| Surface | Route | Visible to | Status |
|---|---|---|---|
| KAI chat | `/agent-hub` | all roles | ✓ live |
| KAI Browse Tools modal | `/agent-hub` → ✨ button | all roles, filtered by role | ✓ shipped this turn |
| Tool Picker (restrict tools per message) | `/agent-hub` → 🔧 button | all roles | ✓ catalog refreshed this turn |
| `/admin/seo` dashboard | `/admin/seo` | admin/owner | ✓ shipped earlier |
| ProductDetailModal SEO tab | per-product modal | admin/owner | ✓ shipped earlier |
| CompanyDetailPage SEO tab | `/admin/crm/companies/{id}` | CRM access | ✓ shipped earlier |
| PinterestImportModal SEO bridge | moodboard import | moodboard users | ✓ shipped earlier |
| `SavedSearchesPanel` | NONE | — | deleted from `src/` |
| `SaveSearchModal` | NONE | — | deleted from `src/` |

## To add a new tool

1. Add a new method on `DataForSEOUnifiedClient` (if it's a DataForSEO endpoint) or a new MIVAA service.
2. Add a route to `seo_agent_routes.py` (or whitelist the kind for the generic dispatcher).
3. Add an agent tool factory in the `seo-*-tools.ts` file for that subject (keywords, domains, backlinks, results pages, audits, own site).
4. Add one line to the tool table in `agent-chat/tools/` (`seo.ts` for SEO): `tool_id: (m, c) => m.createX(c.userId, …)`, in the `group(...)` that says who may have it.
5. Add the id to JARVIS's `tools` array in `AGENT_CONFIGS` (`agent-chat/agents.ts`).
6. **Add an entry under `agentTools/tools/`, and its id to a toolkit under `agentTools/toolkits/`** — this is what makes it discoverable in the Browse Tools modal.
7. Add a card renderer case in `SEOGenericCard.tsx` (or use the fallback raw-payload card).

If you skip step 6, the tool works but users can't discover it through the modal.
