// Capability Registry — the single source of truth for the Agent⇄Page Capability Fabric.
// A "capability" is one business action that should work identically on its PAGE and via the
// AGENT (chat + canvas), staying in sync. Today the same feature is described in up to three
// scattered, drifting places — SIDEBAR_NAV_ITEMS (nav/launcher), agentToolsCatalog.TOOLKITS
// (toolkit picker), and agent-chat AGENT_CONFIGS (tool→agent binding). This registry declares
// each capability ONCE so every surface reads the same definition and can hand off between them.
import type { HubId } from './nav-items';
import { HUBS } from './nav-items';

export interface CapabilityDef {
  /** Stable slug — the handoff id used in `?capability=<id>` deep-links. */
  id: string;
  /** Human label (cards, "Open in {Hub}", etc.). */
  label: string;
  /** Which Hub this capability lives under (for launcher grouping + reverse handoff). */
  hub?: HubId;
  /** Overrides the "Open in {…}" button label when the capability has its own dedicated page
   *  distinct from the Hub landing (e.g. Contracts is grouped under Finance but opens /contracts,
   *  so the button should read "Contracts Hub", not "Finance Hub"). Defaults to the Hub label. */
  openInLabel?: string;
  /** Canonical page route (the "open the page" target). Omit for agent-only capabilities. */
  pageRoute?: string;
  /** Owning agent id (agent-chat AGENT_CONFIGS / roster), e.g. 'interior-designer', 'social-media'. */
  agentId?: string;
  /** Primary agent tool name (supabase/functions/_shared/tools/*), e.g. 'material_search'. */
  agentTool?: string;
  /** Toolkit id in agentToolsCatalog.TOOLKITS, e.g. 'core', 'social'. */
  toolkitId?: string;
  /** Optional default quick-start label to fire when handing off to the agent. */
  quickStartLabel?: string;
  /** DB table backing a draft/record both surfaces can open by id (if any). */
  recordTable?: string;
  /** Canvas artifact kind it renders as on the agent canvas (if any). */
  canvasKind?: string;
  /** Paid-module slug gating this capability (mirrors nav moduleSlug), if any. */
  moduleSlug?: string;
}

/**
 * The registry. Seeded with the well-understood capabilities from the inventory; it grows as
 * we migrate more onto the rails. `pageRoute`/`agentTool`/`toolkitId`/`recordTable`/`canvasKind`
 * are left undefined where that surface genuinely doesn't exist yet (those are the fabric gaps).
 */
export const CAPABILITIES: readonly CapabilityDef[] = [
  // ── Search (core, cross-cutting) ──
  { id: 'material-search', label: 'Material Search', pageRoute: '/discover?tab=products&mode=smart', agentId: 'kai', agentTool: 'material_search', toolkitId: 'core', quickStartLabel: 'Find materials', canvasKind: 'products' },
  { id: 'visual-search', label: 'Visual Search', pageRoute: '/discover?tab=products&mode=smart', agentId: 'kai', agentTool: 'visual_search', toolkitId: 'core', quickStartLabel: 'Identify a Material', canvasKind: 'products' },

  // ── Studio ──
  { id: 'interior', label: 'Interior Design', hub: 'studio', agentId: 'interior-designer', agentTool: 'generate_3d', toolkitId: 'generation', canvasKind: 'render' },
  { id: 'presentation-sheet', label: 'Presentation Sheet', hub: 'studio', agentId: 'interior-designer', agentTool: 'generate_presentation_sheet', toolkitId: 'presentation-sheets', recordTable: 'moodboard_presentation_sheets', canvasKind: 'sheet' },
  { id: 'moodboard', label: 'MoodBoards', hub: 'studio', pageRoute: '/moodboard', recordTable: 'moodboards' },
  { id: 'project', label: 'Projects', hub: 'projects', pageRoute: '/projects', agentId: 'kai', agentTool: 'create_project', toolkitId: 'projects', recordTable: 'projects' },
  // A capability of its own rather than a field on `project`: it is a separately-sold module, it
  // has its own toolkit, and its records are their own table. Its page surface is the Assessment
  // tab inside a project, so `pageRoute` is the list the reader lands on — the report itself is
  // reached through the `project` capability's detail route, which is why the assessment result
  // chunks map to THAT one in RESULT_TYPE_CAPABILITY below.
  { id: 'project-assessment', label: 'AI Assessment', hub: 'projects', pageRoute: '/projects', agentId: 'kai', agentTool: 'assess_project', toolkitId: 'project-assessment', recordTable: 'assessments', moduleSlug: 'project-assessment' },
  // The other two subjects of the same system. Separate capabilities rather than fields on the
  // one above because each is separately SOLD, has its own toolkit and its own agent owner —
  // and because `moduleSlug` here is what tells `toolModuleGates` the agent catalog is not
  // inventing a module no page-gating surface knows.
  { id: 'travel', label: 'Travel', hub: 'sales', openInLabel: 'Travel', pageRoute: '/travel', agentId: 'kai', agentTool: 'search_flights', toolkitId: 'travel', recordTable: 'flight_searches', moduleSlug: 'travel' },
  { id: 'finance-assessment', label: 'AI Assessment — Finance', hub: 'finance', openInLabel: 'Finance', pageRoute: '/finance?tab=assessment', agentId: 'erp', agentTool: 'assess_finance', toolkitId: 'finance-assessment', recordTable: 'assessments', moduleSlug: 'finance-assessment' },
  { id: 'real-estate-assessment', label: 'AI Assessment — Real Estate', hub: 'sales', openInLabel: 'Real Estate', pageRoute: '/properties', agentId: 'property-advisor', agentTool: 'assess_property', toolkitId: 'real-estate-assessment', recordTable: 'assessments', moduleSlug: 'real-estate-assessment' },
  { id: 'catalog', label: 'Catalogs', hub: 'studio', pageRoute: '/catalogs', agentId: 'product-business', agentTool: 'create_catalog', toolkitId: 'catalogs', recordTable: 'presentation_catalogs', canvasKind: 'catalog', moduleSlug: 'presentation-catalogs' },
  // Image Studio — agent-only (no page). Shares the `generation` engine with Interior Design; the
  // nav path adds &generation_mode=image-edit to prime the image pipeline. No distinct agentTool
  // exists yet (the toolkit's quick-starts are the surface) — that's a real fabric gap, not a stub.
  { id: 'image-studio', label: 'Image Studio', hub: 'studio', agentId: 'interior-designer', toolkitId: 'generation', canvasKind: 'image' },

  // ── Marketing ──
  // `pageRoute` was undefined, and that was not a fabric gap — the page exists. Every social post
  // this platform makes is written by the agent into `social_posts`, and the only surface that
  // reads that table is the posts list on the social hub's Analytics section. With no route here
  // the caption card had nowhere to hand off to, so a drafted post was written, charged for, and
  // then unreachable from the thing that made it.
  { id: 'social-post', label: 'Social Post', hub: 'marketing', openInLabel: 'Social Posts', pageRoute: '/profile?tab=social-accounts&section=analytics', agentId: 'social-media', agentTool: 'manage_social', toolkitId: 'social', recordTable: 'social_posts', moduleSlug: 'social-media' },
  { id: 'social-research', label: 'Social Research', hub: 'marketing', openInLabel: 'Research', pageRoute: '/profile?tab=social-accounts&section=research', agentId: 'social-media', agentTool: 'find_viral_posts', toolkitId: 'social-research', quickStartLabel: 'Find Viral Posts', recordTable: 'social_research_posts', moduleSlug: 'social-research' },
  { id: 'email-campaign', label: 'Email Campaign', hub: 'marketing', pageRoute: '/marketing/email', agentId: 'kai', agentTool: 'manage_email_campaign', toolkitId: 'email-marketing', recordTable: 'campaigns', moduleSlug: 'email-marketing' },
  // openInLabel, like contract/warehouse: /automations is its own page, not the Marketing Hub
  // landing, so the hub-label fallback would put "Open in Marketing Hub" on a button that lands
  // on a screen titled Automations.
  { id: 'flow', label: 'Automations', hub: 'marketing', openInLabel: 'Automations', pageRoute: '/automations', agentId: 'kai', agentTool: 'manage_flows', toolkitId: 'flows-toolkit', recordTable: 'flows', moduleSlug: 'flows-toolkit' },
  { id: 'seo-article', label: 'SEO Article', hub: 'marketing', agentId: 'marketing', agentTool: 'create_seo_article', toolkitId: 'seo-article', canvasKind: 'seo' },
  { id: 'seo-research', label: 'SEO Research', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_research_keyword', toolkitId: 'seo-research', canvasKind: 'seo' },
  // The other six SEO clusters Edith owns. They existed in TOOLKITS and in the picker and were
  // reachable from NO menu — `?capability=` is the only deep-link that primes a toolkit without
  // firing one of its quick-starts (`initialToolkitId` is derived from this registry and nowhere
  // else), so a launcher chip for them was impossible until they were declared here. Agent-only,
  // like the two above: `pageRoute` stays undefined because none of them has a page.
  { id: 'seo-domain', label: 'SEO Domain Intel', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_domain_snapshot', toolkitId: 'seo-domain', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'seo-backlinks', label: 'SEO Backlinks', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_backlinks_summary', toolkitId: 'seo-backlinks', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'seo-content', label: 'SEO Content & Tech', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_site_crawl_start', toolkitId: 'seo-content', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'seo-multi-engine', label: 'SEO Multi-Engine', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_google_trends', toolkitId: 'seo-multi-engine', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'seo-composite', label: 'SEO Composite Audits', hub: 'marketing', agentId: 'marketing', agentTool: 'seo_site_review', toolkitId: 'seo-composite', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'ai-visibility', label: 'AI Search Visibility', hub: 'marketing', agentId: 'marketing', agentTool: 'check_llm_visibility', toolkitId: 'ai-visibility', canvasKind: 'seo', moduleSlug: 'seo-toolkit' },
  { id: 'mention-monitoring', label: 'Mention Monitoring', hub: 'marketing', pageRoute: '/mention-monitoring', agentId: 'kai', agentTool: 'track_product_mentions', toolkitId: 'mentions', recordTable: 'tracked_mentions', canvasKind: 'mentions', moduleSlug: 'mention-monitoring' },
  { id: 'price-monitoring', label: 'Price Monitoring', hub: 'sales', pageRoute: '/price-monitoring', agentId: 'kai', agentTool: 'track_product_prices', toolkitId: 'price-monitoring', recordTable: 'tracked_queries', canvasKind: 'result', moduleSlug: 'price-monitoring' },
  { id: 'messaging', label: 'WhatsApp', hub: 'service', pageRoute: '/messaging', agentId: 'social-media', agentTool: 'manage_messaging', toolkitId: 'messaging', recordTable: 'messaging_channels', moduleSlug: 'messaging' },
  { id: 'inbox', label: 'Inbox', hub: 'service', pageRoute: '/inbox', agentId: 'social-media', agentTool: 'manage_inbox', toolkitId: 'inbox', quickStartLabel: 'Open conversations', recordTable: 'inbox_threads', moduleSlug: 'inbox' },
  // `profile_reviews` is scoped to the signed-in user, and Profile → Reviews is the surface that
  // shows exactly that set — so the reviews card has a real page to hand off to. openInLabel
  // because "Open in Service Hub" would name a hub, not the screen it lands on.
  { id: 'google-ads', label: 'Google Ads', hub: 'marketing', openInLabel: 'Google Ads', pageRoute: '/google-ads', agentId: 'marketing', agentTool: 'google_ads_report', toolkitId: 'google-ads', quickStartLabel: 'Campaign Performance', recordTable: 'google_ads_campaign_drafts', moduleSlug: 'google-ads' },
  { id: 'creative-studio', label: 'Creative Studio', hub: 'marketing', openInLabel: 'Creative Studio', pageRoute: '/creative-studio', agentId: 'marketing', agentTool: 'manage_creative', toolkitId: 'creative-studio', quickStartLabel: 'My Campaign Plans', recordTable: 'creative_plans', moduleSlug: 'creative-studio' },
  { id: 'reviews', label: 'Reviews', hub: 'service', openInLabel: 'Reviews', pageRoute: '/profile?tab=reviews', agentId: 'social-media', agentTool: 'manage_reviews', toolkitId: 'reviews', quickStartLabel: 'Unanswered Reviews', recordTable: 'profile_reviews', moduleSlug: 'reviews' },

  // ── Sales ──
  { id: 'quote', label: 'Quote', hub: 'sales', pageRoute: '/quotes', agentId: 'erp', agentTool: 'create_quote', toolkitId: 'quotes', recordTable: 'quotes', canvasKind: 'quote', moduleSlug: 'quotes' },
  { id: 'crm-company', label: 'CRM Company', hub: 'sales', pageRoute: '/crm', agentId: 'kai', agentTool: 'create_company_from_vat', toolkitId: 'crm', recordTable: 'crm_companies', moduleSlug: 'crm' },
  // `crm_meetings` is what this capability lists, so it opens the Calendar SECTION — the
  // Schedule tab's default section is Appointments (public-profile bookings), which is a
  // different table. A link that lands one section away from its own records is the mismatch
  // deepLinkTargets.test.ts exists to catch.
  { id: 'appointments', label: 'Appointments', hub: 'sales', pageRoute: '/profile?tab=schedule&section=calendar', agentId: 'kai', agentTool: 'manage_appointments', toolkitId: 'appointments', quickStartLabel: 'This week', recordTable: 'crm_meetings', moduleSlug: 'crm' },
  // Sales rep portal — the page is literally "the rep portal for quotes", and the `quotes` toolkit
  // (create_quote / generate_quote_pdf / list_my_quotes) is not admin-gated, so a rep can drive it
  // from chat. Wired to that toolkit; no quickStartLabel so opening it primes the toolkit and shows
  // its quick-starts rather than auto-firing one.
  { id: 'sales', label: 'Sales', hub: 'sales', pageRoute: '/sales', agentId: 'erp', agentTool: 'list_my_quotes', toolkitId: 'quotes' },

  // ── Finance ──
  { id: 'invoice', label: 'Invoice', hub: 'finance', pageRoute: '/finance', agentId: 'kai', agentTool: 'manage_finance', toolkitId: 'finance', recordTable: 'invoices', moduleSlug: 'sales-finance' },
  // App-level Finance (the `invoice` entry above is the record-level capability on the same page).
  { id: 'finance', label: 'Finance', hub: 'finance', pageRoute: '/finance', agentId: 'kai', agentTool: 'manage_finance', toolkitId: 'finance', moduleSlug: 'sales-finance' },
  { id: 'contract', label: 'Contracts', hub: 'finance', openInLabel: 'Contracts Hub', pageRoute: '/contracts', agentId: 'erp', agentTool: 'manage_contracts', toolkitId: 'contracts', recordTable: 'contracts', moduleSlug: 'contracts' },
  { id: 'warehouse', label: 'Warehouse', hub: 'finance', openInLabel: 'Warehouse', pageRoute: '/warehouse', agentId: 'kai', agentTool: 'manage_stock', toolkitId: 'stock', moduleSlug: 'stock' },

  // ── People ──
  { id: 'hr', label: 'HR', hub: 'people', pageRoute: '/hr', agentId: 'kai', agentTool: 'manage_hr', toolkitId: 'hr', moduleSlug: 'hr' },
  // Employee self-service. Deliberately NOT wired to `manage_hr` — that one is manager-facing and
  // RBAC-gated on hr.view, which the hr.self persona doesn't have (it would 403 for exactly this
  // page's user). Instead it uses `manage_my_hr`, whose every action hr-api hard-scopes to the
  // caller's own hr_employees row, so an employee can reach their own record and never a colleague's.
  { id: 'my-hr', label: 'My HR', hub: 'people', pageRoute: '/my-hr', agentId: 'kai', agentTool: 'manage_my_hr', toolkitId: 'my-hr', moduleSlug: 'hr' },
];

const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));

export function getCapability(id: string): CapabilityDef | undefined {
  return BY_ID.get(id);
}

/**
 * Agent result-chunk `type` → capability id. Lets the generic AgentResultCard render a reverse
 * "Open in {Hub}" handoff (rail #3) for the rail-4 capability tools without a bespoke card each.
 * Only types whose capability has a real `pageRoute` will actually show a button (buildPageUrl null-
 * checks). A result may carry a record id in its payload (see RESULT_RECORD_KEY) to deep-link.
 */
export const RESULT_TYPE_CAPABILITY: Record<string, string> = {
  price_tracking_started: 'price-monitoring', price_summary: 'price-monitoring',
  email_campaigns_list: 'email-campaign', email_templates_list: 'email-campaign',
  email_campaign_created: 'email-campaign', email_campaign_sent: 'email-campaign',
  crm_company_created: 'crm-company',
  messaging_channels_list: 'messaging', messaging_sent: 'messaging',
  contracts_list: 'contract', contract_sent: 'contract',
  finance_invoices_list: 'invoice', finance_orders_list: 'invoice', finance_payments_list: 'invoice',
  customer_balance_result: 'invoice', finance_invoice_issued: 'invoice',
  inbox_threads_list: 'inbox', inbox_reply_sent: 'inbox',
  // Without this the flows card was a dead end: it listed the workspace's automations and offered
  // no way to reach one — no open, no edit, not even a link to the page they live on. The handoff
  // machinery was already built; `flows_list` simply was not registered to use it.
  flows_list: 'flow',
  reviews_list: 'reviews',
  google_ads_report: 'google-ads',
  google_ads_audit: 'google-ads',
  google_ads_drafts: 'google-ads',
  google_ads_draft: 'google-ads',
  google_ads_change: 'google-ads',
  creative_plan: 'creative-studio',
  creative_plans: 'creative-studio',
  // The whole `manage_social` result family, which had NOT ONE entry here — the same dead end
  // `flows_list` describes above, seven times over. A drafted caption, a published post, an
  // engagement report: each rendered its numbers and offered no way to reach the post list they
  // are about. `social_accounts` is deliberately absent: it is in RESULT_SETUP_DESTINATION, and
  // "connect an account" is the action there, not "open the posts page".
  social_content_generated: 'social-post',
  social_image_generated: 'social-post',
  social_video_generated: 'social-post',
  social_post: 'social-post',
  social_insights: 'social-post',
  social_post_analytics: 'social-post',
  social_best_time: 'social-post',
  social_research_posts: 'social-research',
  social_research_decode: 'social-research',
  social_research_comments: 'social-research',
  social_research_creators: 'social-research',
  social_experiments: 'social-research',
  // The AI Assessment cards. Without these the report is a dead end in exactly the way `flows_list`
  // was: it names findings, ranks actions, and offers no way to reach the project any of it is
  // about. `project` is a DETAIL_ROUTE capability, so the handoff deep-links to /projects/:id
  // when the payload carries `project_id` — which all three of these do.
  // One chunk set, three subjects.
  assessment_report: 'project',
  assessment_actions: 'project',
  assessment_action_applied: 'project',
  receiving_waiting: 'warehouse',
  receiving_differences: 'warehouse',
  receiving_uninvoiced_notes: 'invoice',
  receiving_invoice_created: 'invoice',
};

/** Result types whose "add one of these" is a SETUP flow that only exists in the app UI. */
export const RESULT_SETUP_DESTINATION: Record<string, { destination: string; label: string }> = {
  social_accounts: { destination: 'social-accounts', label: 'Connect an account' },
  social_research_setup: { destination: 'workspace-keys', label: 'Connect your key' },
  // A WhatsApp sender is Meta Embedded Signup brokered by Zernio — same shape, same reason.
  messaging_channels_list: { destination: 'messaging-channels', label: 'Connect a channel' },
  // An embed key is minted on the Keys tab with its own domain allowlist — not by an agent, and
  // "Add key" was the button the list key produced. The tool text already points at
  // Profile → Keys, so the card may as well BE the way there.
  embed_readiness_result: { destination: 'workspace-keys', label: 'Manage embed keys' },
  embed_overview_result: { destination: 'workspace-keys', label: 'Manage embed keys' },
  document_templates_list: { destination: 'admin-knowledge-base', label: 'Add a template' },
  google_ads_account: { destination: 'google-ads-settings', label: 'Open Google Ads settings' },
  creative_brand_kit: { destination: 'creative-studio-brand-kit', label: 'Edit the brand kit' },
  creative_video_templates: { destination: 'creative-studio-video-templates', label: 'Open Video Templates' },
};

/**
 * Result types where "Add {thing}" is not a thing anybody can do — the list is observations, or
 * arrivals, or somebody else's register. The card offers the page handoff and nothing else.
 *
 * The `seo_` family is covered by prefix: every one of those ~25 cards is research output read
 * from DataForSEO/GSC, so "Add keyword"/"Add backlink" is meaningless on all of them at once.
 */
const UNCREATABLE_RESULT_TYPES = new Set([
  'project_report',
  'record_search_results',    // search hits — you add the record, not the hit
  'industrial_facilities',    // the EU industrial register; we do not write to it
  'b2b_company_results',
  'inbox_threads_list',       // a customer opens a thread; we cannot open one for them
  'reviews_list',             // a review you write about yourself is a fake review
  'price_summary',            // competitor prices are observations
  'price_lookup_matches',
  'price_proposal',
  'price_resolution',
  'job_digest_preview',       // a preview of a digest, not a list of things to add to
  'stock_movements',          // a movement is the RECORD of an adjustment, made by adjusting
  'my_hr_documents',          // HR issues these; an employee cannot add one from chat
  'my_hr_punches',            // clock-ins come from the kiosk
  'social_insights',
  'social_post_analytics',
  'social_best_time',
  'social_research_posts',
  'social_research_decode',
  'social_research_comments',
  'social_experiments',
  'google_ads_report',        // figures read from Google
  'google_ads_audit',
  'google_ads_draft',
  'google_ads_change',
  'receiving_waiting',
  'receiving_differences',
  'receiving_uninvoiced_notes',
  'receiving_invoice_created',
  'agent_lessons_list',       // learned from outcomes, never typed in
]);

/** Whether the generic result card should offer "Add {thing}" under this result's list. */
export function resultOffersCreate(resultType?: string): boolean {
  if (!resultType) return true;
  if (resultType in RESULT_SETUP_DESTINATION) return false; // the setup link IS the action
  if (resultType.startsWith('seo_')) return false;
  return !UNCREATABLE_RESULT_TYPES.has(resultType);
}

/** Per-result-type payload key that holds the record id to deep-link (when the page has a detail route). */
export const RESULT_RECORD_KEY: Record<string, string> = {
  crm_company_created: 'company_id',
  finance_invoice_issued: 'invoice_id',
  contract_sent: 'contract_id',
};

/** The "Open in {…}" button label for a capability: the capability's own `openInLabel`
 *  override when set (a dedicated page distinct from its Hub landing), else the Hub label. */
export function capabilityHubLabel(id: string): string | undefined {
  const cap = getCapability(id);
  if (cap?.openInLabel) return cap.openInLabel;
  if (!cap?.hub) return undefined;
  return HUBS.find((h) => h.id === cap.hub)?.label;
}

/**
 * Build the Agent Hub handoff URL for a capability ("send this to the agent"). Prefers a toolkit
 * quick-start (agent + toolkit primed in one hop), else selects the owning agent; carries an
 * optional prompt and record id. Used by page surfaces + the reverse of `?capability=` resolution.
 */
export function buildAgentHandoffUrl(id: string, opts: { prompt?: string; recordId?: string } = {}): string {
  const cap = getCapability(id);
  const params = new URLSearchParams();
  if (cap?.toolkitId && cap.quickStartLabel) {
    params.set('quickstart', `${cap.toolkitId}:${cap.quickStartLabel}`);
  } else if (cap?.agentId) {
    params.set('agent', cap.agentId);
  }
  params.set('capability', id);
  if (opts.recordId) params.set('record', opts.recordId);
  if (opts.prompt) params.set('q', opts.prompt);
  return `/agent-hub?${params.toString()}`;
}

/**
 * Build the "open this in its page/Hub" URL for a capability (reverse handoff from a canvas
 * artifact back to the module page). Appends the record id when the capability's page supports a
 * detail route (`/quotes/:id`, `/finance/invoices/:id`, `/projects/:id`); otherwise returns the
 * list/landing route. Returns null for agent-only capabilities (no page).
 */
export function buildPageUrl(id: string, recordId?: string): string | null {
  const cap = getCapability(id);
  if (!cap?.pageRoute) return null;
  if (recordId && DETAIL_ROUTE_CAPABILITIES.has(id)) {
    return `${cap.pageRoute.replace(/\/$/, '')}/${recordId}`;
  }
  return cap.pageRoute;
}

/** Capabilities whose page is exactly `/{route}/{id}` for a record (so appending the id works).
 *  Invoice is intentionally excluded — its detail route is nested (`/finance/invoices/:id`),
 *  so buildPageUrl('invoice', id) returns the `/finance` list rather than a wrong path. */
const DETAIL_ROUTE_CAPABILITIES = new Set(['quote', 'project']);

/** Resolve the agent + toolkit + quick-start a `?capability=<id>` deep-link should open on the
 *  Agent Hub. `toolkitId` lets the Hub auto-open that toolkit's onboarding (quick-starts) so the
 *  user lands on "here's what you can do" instead of a blank chat. */
export function resolveCapabilityHandoff(id: string): {
  agentId?: string;
  toolkitId?: string;
  quickStart?: { toolkitId: string; label: string };
} {
  const cap = getCapability(id);
  if (!cap) return {};
  return {
    agentId: cap.agentId,
    toolkitId: cap.toolkitId,
    quickStart: cap.toolkitId && cap.quickStartLabel ? { toolkitId: cap.toolkitId, label: cap.quickStartLabel } : undefined,
  };
}
