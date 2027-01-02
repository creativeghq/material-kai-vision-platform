// App Launcher (three-pane) — the center "inner links" per module + the right-column
// quick-CREATE triggers + jump-to shortcuts. EVERY path is a real route or a ?tab= value copied
// DIRECTLY from the target page's own <TabsTrigger> list — never guessed.
// Only ALWAYS-available tabs are listed; role-, module- and BYOK-gated tabs are omitted so a link
// never lands on a blank tab or an upsell. Sales and Inbox have no URL-backed tabs and no nested
// surface → the center shows an "Open" card only.
import {
  Users, Contact, Building2, Tags, ArrowUpCircle, ShoppingCart,
  FileText, Banknote, BarChart3, Plane, CalendarDays, Clock, Briefcase, Wallet,
  FolderOpen, Send, Settings, UserPlus, Receipt, FilePlus, FolderPlus,
  MessageSquarePlus, Megaphone, LayoutTemplate, Store, Landmark, UserMinus,
  CalendarClock, Timer, ClipboardCheck,
  Boxes, TrendingUp, Ship, Truck, ArrowLeftRight, ClipboardList, MapPin, Scale,
  Calculator, Flame, Thermometer, Grid3x3, BookOpen,
  Radar, Search, PenTool, Activity,
  Wand2, Lightbulb, ListChecks, PauseCircle, Workflow,
  Share2, Globe, Coins, CreditCard, ScanLine, MessagesSquare,
  Link2, FileSearch, Layers, BadgeCheck, Bot,
  Bell, Inbox, Images, Gift, Clapperboard, KeyRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { HubId } from './nav-items';
import { PRODUCT_BROWSE_ANY, type Capability } from '@/auth/capabilities';
// A filtered list is spelled ONE way. Hand-writing `?f={"source":…}` here is a URL every router
// resolves and the Inbox reads as "no filter" — the exact silent shape filterUrl exists to stop.
import { filterUrl } from '@/components/core/filters/filterUrl';
// Finance's rail IS its launcher list — one declaration, two surfaces. See the `finance:` entry.
import { FINANCE_SECTIONS, FINANCE_SECTION_GROUPS } from '@/modules/finance/sections';
import { financeTabUrl } from '@/modules/finance/routes';
import { ADMIN_NAV } from '@/components/Admin/HQ/adminNav';
import { QUOTES_TAB } from '@/modules/quotes/routes';

export interface LauncherSection {
  label: string;
  /** Real route or ?tab= deep-link whose value matches the page's own TabsTrigger. */
  to: string;
  icon: LucideIcon;
  /**
   * Entitlement gate for a tab that sits behind a SEPARATE add-on from the app card it hangs under
   * (Real Estate's Property Mgmt / Investments, CRM's Pipeline). The launcher hides the chip unless
   * the workspace owns the slug, so the link never lands on an upsell — and, just as importantly,
   * a workspace that DOES own the add-on still gets the shortcut. Omitting these entries outright
   * was the older answer, and it punished exactly the customers who had paid for them.
   */
  moduleSlug?: string;
  /**
   * Capability gate, same shape as a nav item's `requireAnyCapability`. A `moduleSlug` answers
   * "has this workspace bought it"; this answers "may this PERSON open it", which is a different
   * question and the one a `CapabilityGuard` on the route asks. Without it a shortcut to a guarded
   * route resolves perfectly and then renders an access-denied page — a live link to a wall.
   */
  requireAnyCapability?: Capability[];
  /**
   * Mirrors a route's `requireWorkspaceAdmin`. Entitlement says the workspace BOUGHT the module,
   * which every member shares; this says the person may rewire it. Channels, campaign senders and
   * the workspace-wide social account list all sit behind WorkspaceAdminGuard, so offering them
   * to a plain member is a live link to a wall.
   */
  requireWorkspaceAdmin?: boolean;
  /**
   * Persona gate for the INVITED EXTERNAL accountant, whose workspace role deliberately hides the
   * operational half of Finance. Not a capability and not a purchase: the page itself drops these
   * rows for that role, so a chip without the same gate opens a tab that renders nothing.
   */
  hideForAccountant?: boolean;
  /**
   * Optional heading this chip sits under, for an app whose own page groups its rail. Finance has
   * 24 sections; ungrouped they are a wall of chips that reads nothing like the page they open.
   * Entries sharing a group must be CONTIGUOUS — the renderers segment the list in order.
   */
  group?: string;
}

/** Center-pane sections, keyed by SidebarNavItem.id (=== LauncherApp.id). */
export const LAUNCHER_SECTIONS: Record<string, LauncherSection[]> = {
  // Property Mgmt and Investments carry their own add-on slug — shown to a workspace that owns
  // them, hidden from one that doesn't. Syndication is `canManage`-gated (a role, not a purchase,
  // so there is no slug to hang it on) and Overview is the landing tab "Open" already reaches.
  'real-estate': [
    { label: 'Listings', to: '/properties?tab=listings', icon: Building2 },
    { label: 'Pipeline', to: '/properties?tab=pipeline', icon: ClipboardList },
    { label: 'Leads', to: '/properties?tab=leads', icon: Contact },
    { label: 'Buyers', to: '/properties?tab=buyers', icon: Users },
    { label: 'Sellers', to: '/properties?tab=sellers', icon: Store },
    { label: 'Viewings', to: '/properties?tab=viewings', icon: CalendarDays },
    { label: 'Sales', to: '/properties?tab=sales', icon: Banknote },
    { label: 'Property Mgmt', to: '/properties?tab=lettings', icon: FolderOpen, moduleSlug: 'real-estate-management' },
    { label: 'Investments', to: '/properties?tab=investments', icon: BarChart3, moduleSlug: 'real-estate-investments' },
    // The page shows this tab on `can('realestate.listings.manage')`, so the chip asks the same
    // question. The note above used to say Syndication had "no slug to hang it on" and dropped it
    // entirely — but a capability gate is exactly what `requireAnyCapability` is for.
    { label: 'Syndication', to: '/properties?tab=syndication', icon: Share2, requireAnyCapability: ['realestate.listings.manage'] },
    { label: 'Settings', to: '/properties?tab=settings', icon: Settings, requireAnyCapability: ['workspace.manage'] },
  ],
  crm: [
    // The deal board is the FIRST tab on the page and was in no menu. It carries its own add-on
    // (`ModuleTabGate moduleSlug="deals"` on the pane), so the chip carries the same slug rather
    // than being omitted — a workspace that has paid for Deals should get the shortcut.
    { label: 'Pipeline', to: '/crm?tab=pipeline', icon: ClipboardList, moduleSlug: 'deals' },
    { label: 'Leads', to: '/crm?tab=leads', icon: UserPlus },
    { label: 'Users', to: '/crm?tab=users', icon: Users },
    { label: 'Contacts', to: '/crm?tab=contacts', icon: Contact },
    { label: 'Companies', to: '/crm?tab=companies', icon: Building2 },
    { label: 'Merchandise', to: '/crm?tab=merchandise', icon: Gift },
    { label: 'Supplier Sites', to: '/crm?tab=supplier_sites', icon: KeyRound },
    { label: 'Categories', to: '/crm?tab=categories', icon: Tags },
    { label: 'Settings', to: '/crm?tab=settings', icon: Settings, requireAnyCapability: ['workspace.manage'] },
  ],
  // DERIVED, not listed. This entry was ten hand-written chips against a rail of twenty-five, so
  // Receipts, Credit Notes, Expenses, Delivery Notes, Cheques, Planning, Assets, Time & Billing,
  // AI Assessment, the myDATA Book, myDATA Transmissions, Sourcing, Settings and the Supplier
  // Portal were in the app and in no menu. Every chip it DID hold resolved, so the deep-link guard
  // was green throughout. Add a section to FINANCE_SECTIONS and it appears here; there is no
  // second list to remember. The landing pane is dropped — "Open Finance" already goes there.
  finance: FINANCE_SECTIONS.filter((s) => !s.landing).map((s) => ({
    label: s.label,
    to: financeTabUrl(s.value),
    icon: s.icon,
    ...(s.group ? { group: FINANCE_SECTION_GROUPS[s.group] } : {}),
    ...(s.hideForAccountant ? { hideForAccountant: true } : {}),
  })),
  // In HRPage's own rail order. Departments, Assets, Accounting, Departures and Ergani were on the
  // page and in no menu — Ergani especially, which is the ministry filing surface.
  hr: [
    { label: 'Employees', to: '/hr?tab=employees', icon: Users },
    { label: 'Departments', to: '/hr?tab=departments', icon: Share2 },
    { label: 'Time Off', to: '/hr?tab=timeoff', icon: CalendarDays },
    { label: 'Attendance', to: '/hr?tab=attendance', icon: Clock },
    { label: 'Schedules', to: '/hr?tab=schedules', icon: CalendarClock },
    { label: 'Overtime', to: '/hr?tab=overtime', icon: Timer },
    { label: 'Jobs & Applicants', to: '/hr?tab=recruitment', icon: Briefcase },
    { label: 'Onboarding', to: '/hr?tab=onboarding', icon: ClipboardCheck },
    { label: 'Documents', to: '/hr?tab=documents', icon: FolderOpen },
    { label: 'Assets', to: '/hr?tab=assets', icon: Boxes },
    { label: 'Payroll', to: '/hr?tab=payroll', icon: Wallet },
    { label: 'Accounting', to: '/hr?tab=accounting', icon: Receipt },
    { label: 'Departures', to: '/hr?tab=separations', icon: UserMinus },
    { label: 'Ergani', to: '/hr?tab=ergani', icon: Landmark },
    { label: 'Settings', to: '/hr?tab=settings', icon: Settings, requireAnyCapability: ['workspace.manage'] },
  ],
  'email-marketing': [
    { label: 'Campaigns', to: '/marketing/email?tab=campaigns', icon: Send },
    { label: 'Templates', to: '/marketing/email?tab=templates', icon: FileText },
    { label: 'Contacts', to: '/marketing/email?tab=contacts', icon: Users },
    { label: 'Setup', to: '/marketing/email?tab=setup', icon: Settings },
  ],
  // Warehouse (nav id 'stock', route /warehouse): one chip per STOCK_SECTIONS entry, same groups and gates.
  stock: [
    { label: 'Inventory', to: '/warehouse?tab=inventory', icon: Boxes, group: 'Stock' },
    { label: 'Locations', to: '/warehouse?tab=locations', icon: MapPin, group: 'Stock' },
    { label: 'Lots & Tones', to: '/warehouse?tab=lots', icon: Layers, group: 'Stock' },
    { label: 'Movements', to: '/warehouse?tab=movements', icon: ArrowLeftRight, group: 'Stock' },
    { label: 'Shipments', to: '/warehouse?tab=inbound', icon: Ship, group: 'Inbound' },
    { label: 'Supplier Movements', to: '/warehouse?tab=supplier', icon: ArrowLeftRight, group: 'Inbound', requireAnyCapability: ['movement.record'] },
    { label: 'Receiving Differences', to: '/warehouse?tab=differences', icon: ClipboardCheck, group: 'Inbound', requireAnyCapability: ['movement.record', 'finance.operate'] },
    { label: 'Import Folders', to: '/warehouse?tab=folders', icon: FolderOpen, group: 'Inbound' },
    { label: 'Board', to: '/warehouse?tab=dispatch', icon: Truck, group: 'Dispatch' },
    { label: 'Van Runs', to: '/warehouse?tab=vans', icon: MapPin, group: 'Dispatch', requireAnyCapability: ['movement.record'] },
    { label: 'In Transit', to: '/warehouse?tab=transit', icon: Truck, group: 'Dispatch', requireAnyCapability: ['movement.record'] },
    { label: 'Forecast', to: '/warehouse?tab=resupply', icon: TrendingUp, group: 'Resupply' },
    { label: 'Contracts, Holds & Processing', to: '/warehouse?tab=contracts', icon: FileText, group: 'Resupply' },
    { label: 'Stocktakes', to: '/warehouse?tab=counts', icon: ClipboardList, group: 'Stock Counts' },
    { label: 'Year-End Inventory (Απογραφή)', to: '/warehouse?tab=apografi', icon: BookOpen, group: 'Stock Counts' },
    { label: 'Value', to: '/warehouse?tab=valuation', icon: Scale, group: 'Valuation' },
    { label: 'Ageing', to: '/warehouse?tab=ageing', icon: Clock, group: 'Valuation' },
    { label: 'Rebates', to: '/warehouse?tab=rebates', icon: Coins, group: 'Valuation' },
  ],
  // MoodBoards (nav id 'moodboard', route /moodboard). The board list is the Open target; the
  // high-value work is the AI presentation sheets — surface them as ONE agent deep-link so a click
  // opens the studio primed on the presentation-sheets toolkit (its picker offers all 9 sheet types,
  // incl. the "design breakdown" board) instead of hunting for the per-board Sheets tab.
  // (sheets are an agent capability, not a page tab.
  moodboard: [
    { label: 'Presentation Sheets', to: '/agent-hub?capability=presentation-sheet', icon: LayoutTemplate },
  ],
  // Projects (nav id 'projects', route /projects). No URL tabs on the page, but the module owns
  // real agent + calculator capabilities that were invisible in the menu: the purchase-sheet builder
  // (agent) and the three estimators (real pages under /tools). Surface them here.
  projects: [
    { label: 'My Tasks', to: '/projects/my-tasks', icon: ListChecks },
    { label: 'Purchase Sheet', to: '/agent-hub?capability=project', icon: ClipboardList },
    { label: 'Project Estimator', to: '/tools/project-plan', icon: Calculator },
    { label: 'Heat-Pump Sizer', to: '/tools/heat-pump', icon: Flame },
    { label: 'Heating Cost Compare', to: '/tools/heating-cost', icon: Thermometer },
    { label: 'Interior Design Cost', to: '/tools/interior-design-cost', icon: Calculator },
    { label: 'Tile Calculator', to: '/tools/tile-calculator', icon: Calculator },
    { label: 'Tile Installation Guide', to: '/tools/tile-installation', icon: Grid3x3 },
    { label: 'Installation Guides', to: '/guides', icon: BookOpen, moduleSlug: 'installation-guides' },
  ],
  // Contracts (nav id 'contracts'). The tile itself deep-links into the agent (drafting +
  // send-for-signature); `/contracts` is the real list page, registered by the contracts module.
  // It used to surface as a SECOND "Contracts" card in the launcher's "More" group — deduped in
  // useLauncherApps, so the list has to be reachable from this card instead.
  contracts: [
    { label: 'All Contracts', to: '/contracts', icon: FileText },
  ],
  // Quotes (nav id 'quotes', route /quotes). The list is the Open target; Price Monitoring is nested
  // here as an agent deep-link (folded in from a standalone tile to keep the Sales list lean).
  // QuotesPage's own gates: Customer Requests for a workspace admin, the network tabs on network.manage.
  quotes: [
    { label: 'Customer Requests', to: `/quotes?tab=${QUOTES_TAB.customerRequests}`, icon: Inbox, requireWorkspaceAdmin: true },
    { label: 'Network Requests', to: `/quotes?tab=${QUOTES_TAB.requests}`, icon: ArrowLeftRight, requireAnyCapability: ['network.manage'] },
    { label: 'Quote Settings', to: `/quotes?tab=${QUOTES_TAB.settings}`, icon: Settings, requireAnyCapability: ['network.manage'] },
    { label: 'Tracked Prices', to: '/price-monitoring', icon: TrendingUp, moduleSlug: 'price-monitoring', requireWorkspaceAdmin: true },
    { label: 'Price Monitoring', to: '/agent-hub?capability=price-monitoring', icon: TrendingUp },
  ],
  // Mention Monitoring now has its own Marketing tile pointing at the DASHBOARD; this is the agent
  // side of the same capability, so it hangs off that tile rather than off Social Media, where it
  // was the only way in and pointed away from the page.
  'mention-monitoring': [
    { label: 'Ask the Agent', to: '/agent-hub?capability=mention-monitoring', icon: Radar },
  ],
  // SEO & Content (agent app, seo-toolkit). One tile for both research and article writing —
  // Content Writer merged in here as a section instead of a separate tile.
  seo: [
    { label: 'Keyword Research', to: '/agent-hub?capability=seo-research', icon: Search },
    { label: 'Write an Article', to: '/agent-hub?capability=seo-article', icon: PenTool },
  ],
  // SEO Module (nav id 'seo-websites', /profile?tab=websites). The tile itself is the connected
  // WEBSITES surface — free, ungated. These chips are the rest of Edith's SEO bench: six toolkit
  // clusters that existed in the picker and were reachable from no menu at all. `?capability=`
  // primes the toolkit and shows its quick-starts without firing one, which is what makes a chip
  // an entry point rather than a spend.
  // Both gates are real, and they are different questions.
  'seo-websites': [
    { label: 'Connected Websites', to: '/profile?tab=websites', icon: Globe },
    { label: 'Keyword Research', to: '/agent-hub?capability=seo-research', icon: Search, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Write an Article', to: '/agent-hub?capability=seo-article', icon: PenTool, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Domain Intel', to: '/agent-hub?capability=seo-domain', icon: Globe, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Backlinks', to: '/agent-hub?capability=seo-backlinks', icon: Link2, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Content & Tech', to: '/agent-hub?capability=seo-content', icon: FileSearch, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Beyond Google', to: '/agent-hub?capability=seo-multi-engine', icon: Layers, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Full Site Audit', to: '/agent-hub?capability=seo-composite', icon: BadgeCheck, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'AI Visibility', to: '/agent-hub?capability=ai-visibility', icon: Bot, moduleSlug: 'seo-toolkit', requireAnyCapability: ['agent.use'] },
    { label: 'Ads', to: '/google-ads', icon: Megaphone, moduleSlug: 'google-ads', requireAnyCapability: ['marketing.seo'] },
  ],
  'creative-studio': [
    { label: 'Plans', to: '/creative-studio?tab=plans', icon: ClipboardList },
    { label: 'Video Templates', to: '/creative-studio?tab=video-templates', icon: Clapperboard },
    { label: 'Library', to: '/creative-studio?tab=library', icon: Images },
  ],
  // Image Studio (agent app). Its path uses ?generation_mode= rather than ?capability=, so the
  // launcher's capability-quickstart fallback can't resolve anything → it rendered empty. These
  // deep-link straight into real `generation` toolkit quick-starts via `?quickstart=<toolkit>:<label>`
  // (honored by pages/AgentHub.tsx independently of ?capability=). Labels after the colon MUST match
  // the toolkit quick_start `label` verbatim; the display label here is ours (image-neutral wording).
  'image-studio': [
    { label: 'Edit an Image', to: '/agent-hub?capability=image-studio&generation_mode=image-edit&quickstart=generation:Edit%20a%20Photo', icon: Wand2 },
    { label: 'Re-Light an Image', to: '/agent-hub?capability=image-studio&quickstart=generation:Re-Light%20a%20Room', icon: Lightbulb },
  ],
  // Automations: the page IS the editor (list + visual builder). The agent chips are the other way in.
  automations: [
    { label: 'Your Automations', to: '/automations', icon: Workflow },
    { label: 'Platform Notifications', to: '/automations#platform-defaults', icon: Bell },
    { label: 'My Flows (Agent)', to: '/agent-hub?capability=flow&quickstart=flows-toolkit:My%20Flows', icon: ListChecks },
    { label: 'Pause a Flow', to: '/agent-hub?capability=flow&quickstart=flows-toolkit:Pause%20a%20Flow', icon: PauseCircle },
  ],
  // Headquarters: DERIVED from ADMIN_NAV, grouped as the HQ sidebar groups it. Overview is "Open".
  'operator-hq': ADMIN_NAV.flatMap((g) => g.items
    .filter((d) => d.id !== 'overview')
    .map((d) => ({ label: d.label, to: d.path, icon: d.icon, ...(g.label ? { group: g.label } : {}) }))),
  'operator-flows': [
    { label: 'Flow Builder', to: '/flows?tab=builder', icon: Workflow },
    { label: 'System Areas', to: '/flows?tab=areas', icon: Layers },
    { label: 'Run History', to: '/flows?tab=history', icon: Activity },
  ],
  // EmailManagementPage rail; Analytics is the landing pane.
  'operator-emails': [
    { label: 'Delivery Log', to: '/emails?tab=logs', icon: ListChecks },
    { label: 'Domains', to: '/emails?tab=domains', icon: Globe },
    { label: 'Templates', to: '/emails?tab=templates', icon: LayoutTemplate },
    { label: 'Actions', to: '/emails?tab=actions', icon: Workflow },
    { label: 'Campaigns', to: '/emails?tab=campaigns', icon: Send },
  ],
  // MessagingManagementPage rail; Channels is the landing pane.
  'operator-whatsapp': [
    { label: 'Templates', to: '/messaging?tab=templates', icon: LayoutTemplate },
    { label: 'Campaigns', to: '/messaging?tab=campaigns', icon: Send },
    { label: 'Message Log', to: '/messaging?tab=logs', icon: ListChecks },
    { label: 'Analytics', to: '/messaging?tab=analytics', icon: BarChart3 },
    { label: 'Opt-Outs', to: '/messaging?tab=optouts', icon: UserMinus },
  ],
  // EmployeeSelfServicePage rail; Clock is the landing pane.
  'my-hr': [
    { label: 'Profile', to: '/my-hr?tab=profile', icon: Users },
    { label: 'Onboarding', to: '/my-hr?tab=onboarding', icon: ClipboardCheck },
    { label: 'Time Off', to: '/my-hr?tab=timeoff', icon: CalendarDays },
    { label: 'Documents', to: '/my-hr?tab=documents', icon: FolderOpen },
  ],
  // Catalogs tile opens the agent builder; the list and its sources are pages (workspace admin).
  catalogs: [
    { label: 'All Catalogs', to: '/catalogs', icon: BookOpen, requireWorkspaceAdmin: true },
    { label: 'Catalog Sources', to: '/catalogs/sources', icon: Boxes, requireWorkspaceAdmin: true },
  ],
  // Templates (#322). The library filters on ?type=, whose values are the LIVE_TEMPLATE_TYPES keys
  // in src/services/templates/schema.ts — not a tab list. Keep these in step with that array.
  templates: [
    { label: 'Invoices', to: '/templates?type=invoice', icon: Receipt },
    { label: 'Quotes', to: '/templates?type=quote', icon: FilePlus },
    { label: 'Orders', to: '/templates?type=order', icon: ShoppingCart },
    { label: 'Expenses', to: '/templates?type=expense', icon: ArrowUpCircle },
    { label: 'Projects', to: '/templates?type=project', icon: FolderPlus },
    { label: 'Moodboards', to: '/templates?type=moodboard', icon: LayoutTemplate },
    { label: 'Contracts', to: '/templates?type=contract', icon: FileText },
    { label: 'Onboarding', to: '/templates?type=hr_onboarding', icon: ClipboardList },
    { label: 'Listings', to: '/templates?type=property_listing', icon: Building2 },
    { label: 'Customer Terms', to: '/templates?type=crm_company', icon: Contact },
  ],
  // Blueprints — the source rail on BlueprintLibraryPage. "All" is what Open reaches, so it is not
  // repeated here. Giving this card sub-picks is also what takes it OUT of the launcher's Jump-to
  // rail: that rail is for apps with nothing to expand, computed from these entries rather than
  // listed by hand, so a card gains chips and leaves the rail in one move.
  blueprints: [
    { label: 'My Blueprints', to: '/blueprints', icon: LayoutTemplate },
  ],
  // Market Trends — the four sub-areas of MarketTrendsTab (its MARKET_TABS array).
  'market-trends': [
    { label: 'Demand', to: '/market-trends?tab=demand', icon: TrendingUp },
    { label: 'Discovery', to: '/market-trends?tab=discovery', icon: Search },
    { label: 'Buyers', to: '/market-trends?tab=buyers', icon: Users },
    { label: 'Activity', to: '/market-trends?tab=activity', icon: Activity },
  ],
  // Sales Channels: one chip per channel, each behind its own channel module.
  commerce: [
    { label: 'Shopify', to: '/commerce?platform=shopify', icon: Store, moduleSlug: 'commerce-shopify' },
    { label: 'WooCommerce', to: '/commerce?platform=woocommerce', icon: Store, moduleSlug: 'commerce-woocommerce' },
    { label: 'Skroutz', to: '/commerce?platform=skroutz', icon: Store, moduleSlug: 'commerce-skroutz' },
  ],
  // Service Hub: every tile opens its page; these are the page's own views, then the agent.
  inbox: [
    { label: 'WhatsApp', to: filterUrl('/inbox', 'f', { source: 'whatsapp' }), icon: MessagesSquare },
    { label: 'Email', to: filterUrl('/inbox', 'f', { source: 'email' }), icon: Send },
    { label: 'Social DMs', to: filterUrl('/inbox', 'f', { source: 'social_dm' }), icon: Share2 },
    { label: 'Social Comments', to: filterUrl('/inbox', 'f', { source: 'social_comments' }), icon: MessagesSquare },
    { label: 'Lead Forms', to: filterUrl('/inbox', 'f', { source: 'lead_form' }), icon: ClipboardList },
    { label: 'Profile Enquiries', to: filterUrl('/inbox', 'f', { source: 'public_profile' }), icon: Contact },
  ],
  // SocialHubPanel offers the WhatsApp sections to a workspace manager only.
  messaging: [
    { label: 'Get a Number', to: '/profile?tab=social-accounts&section=wa-numbers', icon: UserPlus, requireWorkspaceAdmin: true },
    { label: 'Templates', to: '/profile?tab=social-accounts&section=wa-templates', icon: LayoutTemplate, requireWorkspaceAdmin: true },
    { label: 'Forms', to: '/profile?tab=social-accounts&section=wa-forms', icon: ClipboardList, requireWorkspaceAdmin: true },
    { label: 'Campaigns', to: '/profile?tab=social-accounts&section=wa-campaigns', icon: Send, requireWorkspaceAdmin: true },
    { label: 'Message Log', to: '/profile?tab=social-accounts&section=wa-logs', icon: ListChecks, requireWorkspaceAdmin: true },
    { label: 'Analytics', to: '/profile?tab=social-accounts&section=wa-analytics', icon: BarChart3, requireWorkspaceAdmin: true },
    { label: 'Opt-Outs', to: '/profile?tab=social-accounts&section=wa-optouts', icon: UserMinus, requireWorkspaceAdmin: true },
    { label: 'Message with the Agent', to: '/agent-hub?capability=messaging', icon: Bot, requireAnyCapability: ['agent.use'] },
  ],
  reviews: [
    { label: 'Reply with the Agent', to: '/agent-hub?capability=reviews', icon: Bot, requireAnyCapability: ['agent.use'] },
  ],
  // Docs (module registry entry; its launcher id is the module SLUG, not a SIDEBAR_NAV_ITEMS id).
  // The page is a list + editor with no URL tabs, so the useful inner link is the create verb —
  // see LAUNCHER_ACTIONS below. Categories are free text typed per doc, not a fixed vocabulary, so
  // there is nothing stable to list here: a chip per category would be a different menu per
  // workspace and would break the moment someone renamed one.
  // Sales/Inbox have no URL tabs → Open-only.
};

// Right-column context-aware quick-CREATE triggers, keyed by SidebarNavItem.id.
export const LAUNCHER_ACTIONS: Record<string, LauncherSection[]> = {
  crm: [
    { label: 'New Contact', to: '/crm?new=contact', icon: UserPlus },
    { label: 'New Company', to: '/crm?new=company', icon: Building2 },
  ],
  finance: [
    { label: 'New Invoice', to: '/finance?new=invoice', icon: Receipt },
    { label: 'New Order', to: '/finance?tab=doc_orders&new=order', icon: ShoppingCart },
  ],
  quotes: [
    { label: 'New Quote', to: '/quotes?new=quote', icon: FilePlus },
  ],
  projects: [
    { label: 'New Project', to: '/projects?new=project', icon: FolderPlus },
  ],
  sales: [
    { label: 'New Order', to: '/sales?new=order', icon: ShoppingCart },
  ],
  inbox: [
    { label: 'New Conversation', to: '/inbox?new=conversation', icon: MessageSquarePlus },
  ],
  hr: [
    { label: 'New Employee', to: '/hr?tab=employees&new=employee', icon: UserPlus },
  ],
  stock: [
    { label: 'New Stocktake', to: '/warehouse?tab=counts&new=count', icon: ClipboardList },
  ],
  'email-marketing': [
    { label: 'New Campaign', to: '/marketing/email?new=campaign', icon: Megaphone },
    { label: 'New Template', to: '/marketing/email?tab=templates&new=template', icon: LayoutTemplate },
  ],
  // Automations has no page create-modal (a flow is built by the agent), so this create trigger is
  // an agent deep-link into the flows-toolkit "Create a flow" quick-start, which opens a real
  // guided form (name / trigger / action) and then runs manage_flows. Wired, not inert.
  automations: [
    { label: 'New Automation', to: '/automations?new=automation', icon: Workflow },
    { label: 'Create with AI', to: '/agent-hub?capability=flow&quickstart=flows-toolkit:Create%20a%20Flow', icon: Workflow },
  ],
  docs: [
    { label: 'New Doc', to: '/docs?new=doc', icon: FilePlus },
  ],
};

/**
 * Right-column "Jump to", PER HUB. The rail follows the Hub selected on the left, so the menu
 * changes as you move through it instead of showing the same three links under every hub.
 */
export const LAUNCHER_HUB_SHORTCUTS: Record<HubId, LauncherSection[]> = {
  // The channels marketing actually has to keep connected, plus the one-off scan that needs no
  // module (the Mention Monitoring tile is the subscribed version of the same capability).
  marketing: [
    { label: 'Social Accounts', to: '/profile?tab=social-accounts', icon: Share2 },
    { label: 'My Websites', to: '/profile?tab=websites', icon: Globe },
    { label: 'Quick Mention Scan', to: '/tools/mention-scan', icon: Radar },
  ],
  // What a rep reaches for around a quote but never finds on the Quotes card: the catalog they
  // price from, a saved starting point, and their own trip card.
  sales: [
    // /discover is wrapped in <CapabilityGuard anyOf={PRODUCT_BROWSE_ANY}> — carry the same gate.
    { label: 'Find Materials', to: '/discover?tab=products', icon: Search, requireAnyCapability: PRODUCT_BROWSE_ANY },
    { label: 'Quote Templates', to: '/templates?type=quote', icon: FilePlus },
    { label: 'My Trip Expenses', to: '/trip-expenses', icon: Plane },
  ],
  // Finance's own cards cover documents and stock; what they never cover is what the workspace
  // itself is paying for.
  finance: [
    { label: 'Invoice Templates', to: '/templates?type=invoice', icon: Receipt },
    { label: 'Credits & Top-Ups', to: '/billing/credits', icon: Coins },
    { label: 'Subscription', to: '/billing/subscriptions', icon: CreditCard },
  ],
  // Service is three agent surfaces (Inbox / WhatsApp / Reviews); the personal side of the same
  // conversations lives on the profile and is otherwise unreachable from this menu — except
  // profile enquiries, which are now Inbox threads tagged `Public profile` rather than a
  // separate screen, so this points at that filtered view of the one Inbox.
  service: [
    { label: 'My Appointments', to: '/profile?tab=schedule&section=appointments', icon: CalendarDays },
    { label: 'Knowledge Base', to: '/knowledge-base', icon: BookOpen },
  ],
  projects: [
    { label: 'Project Templates', to: '/templates?type=project', icon: LayoutTemplate },
  ],
  studio: [
    { label: 'Showroom Scenes', to: '/showroom-scenes', icon: Images, moduleSlug: 'showroom-scenes', requireAnyCapability: ['moodboards.use'] },
    { label: 'Kitchen Calculator', to: '/tools/kitchen-cost', icon: Calculator },
    { label: 'Identify a Material', to: '/agent-hub?capability=visual-search', icon: ScanLine },
    { label: 'Moodboard Templates', to: '/templates?type=moodboard', icon: LayoutTemplate },
  ],
  // HR's card is the manager view of everyone; these are the employee's own surfaces.
  people: [
    { label: 'Onboarding Templates', to: '/templates?type=hr_onboarding', icon: ClipboardCheck },
    { label: 'My Documents', to: '/profile?tab=documents', icon: FolderOpen },
    { label: 'My Calendar', to: '/profile?tab=schedule&section=calendar', icon: CalendarDays },
  ],
  // Catalogue import runs in the agent (the Data Import page left the HQ menu for that reason).
  operator: [
    { label: 'Ingest a Catalogue', to: '/agent-hub?quickstart=catalog-ingestion:Ingest%20a%20Catalogue', icon: Bot },
    { label: 'Ingestion Status', to: '/agent-hub?quickstart=catalog-ingestion:Ingestion%20Status', icon: Activity },
  ],
};

/**
 * Fallback for the catch-all "More" group — apps with no `hub` (Templates, registry modules), which
 * by definition cut across every hub and so have no hub-specific set of their own.
 */
export const LAUNCHER_SHORTCUTS: LauncherSection[] = [
  { label: 'Quotes', to: '/quotes', icon: FileText },
  { label: 'Orders', to: '/finance?tab=doc_orders', icon: ShoppingCart },
  { label: 'Contacts', to: '/crm?tab=contacts', icon: Contact },
];
