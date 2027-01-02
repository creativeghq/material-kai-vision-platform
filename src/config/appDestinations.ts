// Where the platform's own places ARE — one registry, so naming a place and linking to it are
// the same act.

import { DEFAULT_BRAND_URL } from '@/utils/brandPage';
import { FINANCE_BASE, FINANCE_TAB } from '@/modules/finance/routes';

export interface AppDestination {
  /** Stable id — what a result card / capability refers to the place by. */
  id: string;
  /**
   * The platform's own name for the place, spelled the way a reply says it out loud:
   * "Profile → Social Accounts". Matching is case-insensitive and separator-agnostic, so
   * `Profile -> social accounts` and `Profile > Social Accounts` all resolve here.
   *
   * MUST have at least two segments. A one-word destination ("Inbox") cannot be linkified
   * without swallowing every ordinary sentence that happens to use the word.
   */
  breadcrumb: string;
  /** In-app route, including any `?tab=` the destination needs to actually land on it. */
  route: string;
  /** Other names the same place goes by, matched exactly like `breadcrumb`. */
  aliases?: string[];
}

export const APP_DESTINATIONS: readonly AppDestination[] = [
  // ── Profile (the tenant's own settings; every tab here is a `TabsTrigger` value in
  //    `src/pages/UserProfilePage.tsx`, checked by the guard test) ──
  {
    id: 'social-accounts',
    breadcrumb: 'Profile → Social Accounts',
    route: '/profile?tab=social-accounts',
    // The workspace-wide overview page says it this way, and so do people.
    aliases: ['My Profile → Social Accounts', 'Settings → Social Accounts'],
  },
  { id: 'social-research', breadcrumb: 'Profile → Social Accounts → Research', route: '/profile?tab=social-accounts&section=research' },
  { id: 'modules', breadcrumb: 'Profile → Modules', route: '/profile?tab=modules', aliases: ['Settings → Modules', 'Profile → Apps'] },
  { id: 'workspace-keys', breadcrumb: 'Profile → Keys', route: '/profile?tab=keys', aliases: ['Settings → Keys'] },
  { id: 'quick-fill', breadcrumb: 'Profile → Keys → Quick Fill', route: '/profile?tab=keys&section=quick-fill' },
  { id: 'inbox-email-rules', breadcrumb: 'Inbox → Settings → Email Rules', route: '/inbox?settings=rules', aliases: ['Settings → Email Rules', 'Inbox → Rules', 'Inbox → Email Rules'] },
  { id: 'inbox-settings', breadcrumb: 'Inbox → Settings', route: '/inbox?settings=assistant' },
  { id: 'cockpit', breadcrumb: 'Agent Hub → Cockpit', route: '/agent-hub?view=cockpit', aliases: ['JARVIS → Cockpit'] },
  { id: 'supplier-sites', breadcrumb: 'CRM → Supplier Sites', route: '/crm?tab=supplier_sites' },
  { id: 'team', breadcrumb: 'Profile → Team', route: '/profile?tab=team' },
  { id: 'agent-lessons', breadcrumb: 'Profile → Agent Lessons', route: '/profile?tab=agent-lessons' },
  // Calendar and Appointments are SECTIONS of the Schedule tab now, and the breadcrumb keeps
  // naming the section rather than the tab: a reply that says "Profile → Schedule" and lands on
  // Appointments would be the mismatch this file exists to remove. The tab's own name is the
  // alias, so prose spelling it that way still links somewhere real.
  {
    id: 'calendar',
    breadcrumb: 'Profile → Calendar',
    route: '/profile?tab=schedule&section=calendar',
    aliases: ['Profile → Schedule → Calendar', 'Profile → My Calendar'],
  },
  {
    id: 'appointments',
    breadcrumb: 'Profile → Appointments',
    route: '/profile?tab=schedule&section=appointments',
    aliases: ['Profile → Schedule → Appointments'],
  },
  {
    id: 'availability',
    breadcrumb: 'Profile → Availability',
    route: '/profile?tab=schedule&section=availability',
    aliases: ['Profile → Schedule → Availability', 'Profile → Appointment Availability'],
  },
  { id: 'websites', breadcrumb: 'Profile → Websites', route: '/profile?tab=websites' },
  { id: 'website-brand', breadcrumb: 'Profile → Websites → Brand', route: DEFAULT_BRAND_URL, aliases: ['Creative Studio → Brand Kit'] },
  { id: 'webhooks', breadcrumb: 'Profile → Webhooks', route: '/profile?tab=webhooks' },
  { id: 'credits', breadcrumb: 'Profile → Credits', route: '/profile?tab=credits' },
  { id: 'subscription', breadcrumb: 'Profile → Subscription', route: '/profile?tab=subscription' },
  { id: 'profile-reviews', breadcrumb: 'Profile → Reviews', route: '/profile?tab=reviews' },
  // The first-run walkthrough. It lives in the profile menu rather than on a tab, so the
  // breadcrumb names the menu it is actually in and the route is the page it actually is.
  {
    id: 'start-here',
    breadcrumb: 'Profile → Start Here',
    route: '/start-here',
    aliases: ['Start Here → Setup', 'Profile → Getting Started'],
  },
  // Where the workspace's public handle is set — the first segment of every catalog link it
  // shares. On the catalogs page itself, because that is the only place it has consequences.
  {
    id: 'catalog-public-address',
    breadcrumb: 'Catalogs → Public address',
    route: '/catalogs',
    aliases: ['Catalogs → Public URL'],
  },

  // ── Module pages ──
  // WhatsApp connect lives on the profile's channels rail, beside the social accounts — same
  // Zernio account, same mental model. `?section=whatsapp` is that rail's declared external
  // contract (SocialHubPanel), not one of its internal section names. `/messaging` still exists
  // but is workspace-admin-gated, so it is the wrong place to send the person connecting.
  {
    id: 'messaging-channels',
    // The breadcrumb has to NAME where the link goes — a card that says "Messaging → Channels"
    // and lands on the profile is the same mismatch this file exists to remove. The old name
    // stays as an alias so prose still carrying it links to the surface that replaced it.
    breadcrumb: 'Profile → Social Accounts → WhatsApp',
    route: '/profile?tab=social-accounts&section=whatsapp',
    aliases: ['Messaging → Channels'],
  },
  {
    id: 'whatsapp-forms',
    breadcrumb: 'Profile → Social Accounts → WhatsApp forms',
    route: '/profile?tab=social-accounts&section=wa-forms',
  },
  {
    id: 'quote-requests',
    breadcrumb: 'Quotes → Requests',
    route: '/quotes?tab=requests',
    // `raise_quote_request` names the sub-tab it lands in; link the whole phrase rather than
    // half of it.
    aliases: ['Quotes → Requests → Incoming'],
  },
  // The Orders pane is keyed `doc_orders`, not `orders` — read from the module's own constant so
  // this cannot become the "valid URL, blank pane" link that FINANCE_TAB was written to stop.
  { id: 'finance-settings', breadcrumb: 'Finance → Settings', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.settings}` },
  { id: 'finance-warranties', breadcrumb: 'Finance → Settings → Catalogue → Warranties', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.settings}&section=catalogue&pane=warranties` },
  { id: 'finance-orders', breadcrumb: 'Finance → Orders', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.orders}` },
  { id: 'finance-payables', breadcrumb: 'Finance → Payables', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.payables}` },
  // Where a supplier invoice that arrived in the Inbox is booked. The attachment card links here.
  { id: 'finance-expenses', breadcrumb: 'Finance → Expenses', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.expenses}`, aliases: ['Finance → Bills'] },
  { id: 'warehouse-scan', breadcrumb: 'Warehouse → Scan', route: '/warehouse/scan' },
  { id: 'finance-travel', breadcrumb: 'Finance → Travel', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.travel}` },
  { id: 'finance-trip-cards', breadcrumb: 'Finance → Expense Cards', route: `${FINANCE_BASE}?tab=${FINANCE_TAB.tripCards}`, aliases: ['Finance → Trip Cards'] },
  { id: 'marketing-email', breadcrumb: 'Marketing → Email', route: '/marketing/email' },
  { id: 'automations', breadcrumb: 'Marketing → Automations', route: '/automations' },
  { id: 'google-ads-settings', breadcrumb: 'Ads → Settings', route: '/google-ads?tab=settings', aliases: ['Google Ads → Settings'] },
  { id: 'google-ads-drafts', breadcrumb: 'Ads → Google Drafts', route: '/google-ads?tab=drafts', aliases: ['Google Ads → Drafts'] },
  { id: 'google-ads-overview', breadcrumb: 'Ads → Overview', route: '/google-ads?tab=overview', aliases: ['Google Ads → Overview'] },
  { id: 'ads-meta', breadcrumb: 'Ads → Facebook & Instagram', route: '/google-ads?tab=meta' },
  { id: 'ads-tiktok', breadcrumb: 'Ads → TikTok', route: '/google-ads?tab=tiktok' },
  { id: 'ads-results', breadcrumb: 'Ads → Results', route: '/google-ads?tab=results' },
  { id: 'ads-competitors', breadcrumb: 'Ads → Competitor Ads', route: '/google-ads?tab=competitors' },
  { id: 'creative-studio-plans', breadcrumb: 'Creative Studio → Plans', route: '/creative-studio?tab=plans' },
  { id: 'creative-studio-video-templates', breadcrumb: 'Creative Studio → Video Templates', route: '/creative-studio?tab=video-templates' },
  { id: 'creative-studio-library', breadcrumb: 'Creative Studio → Library', route: '/creative-studio?tab=library' },
  { id: 'showroom-scenes', breadcrumb: 'Showroom Scenes → All Scenes', route: '/showroom-scenes' },

  // ── Operator surfaces (admin-only pages; the link still resolves, the page guards itself) ──
  {
    id: 'background-tasks',
    breadcrumb: 'Admin → Background Tasks',
    route: '/admin/agent-ops?tab=background-agents',
    aliases: ['Admin → Background Agents'],
  },
  {
    id: 'server-maintenance',
    breadcrumb: 'Admin → Agent Ops → Servers',
    route: '/admin/agent-ops?tab=servers',
    aliases: ['Agent Ops → Servers', 'Admin → Server Maintenance'],
  },
  {
    id: 'platform-jobs',
    breadcrumb: 'Admin → Agent Ops → Processes',
    route: '/admin/agent-ops?tab=processes',
    aliases: ['Agent Ops → Processes', 'Admin → Background Jobs'],
  },
  { id: 'website-quality', breadcrumb: 'Admin → Website Quality', route: '/admin/website-quality' },
  { id: 'admin-flows', breadcrumb: 'Admin → Flows', route: '/flows' },
  { id: 'admin-knowledge-base', breadcrumb: 'Admin → Knowledge Base', route: '/admin/knowledge-base' },
  { id: 'admin-writing-rules', breadcrumb: 'Admin → Writing Rules', route: '/admin/ai-configs?tab=writing-rules' },
  { id: 'admin-field-roles', breadcrumb: 'Admin → Field Roles', route: '/admin/materials-data?tab=ai-review&view=field-roles' },
];

const BY_ID = new Map(APP_DESTINATIONS.map((d) => [d.id, d]));

export function getDestination(id: string): AppDestination | undefined {
  return BY_ID.get(id);
}

/** The route for a destination id, or null when nothing is registered under that id. */
export function destinationRoute(id: string): string | null {
  return BY_ID.get(id)?.route ?? null;
}

/**
 * Every name a destination answers to (breadcrumb + aliases), paired with its route.
 * The linkifier builds its pattern from this; nothing else should need it.
 */
export function destinationPhrases(): Array<{ phrase: string; route: string }> {
  return APP_DESTINATIONS.flatMap((d) =>
    [d.breadcrumb, ...(d.aliases ?? [])].map((phrase) => ({ phrase, route: d.route })),
  );
}
