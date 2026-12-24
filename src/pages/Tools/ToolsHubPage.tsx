/** Public tools hub (/tools), outside <AuthGuard>. A new entry in TOOLS surfaces another tool. */

import { Link } from 'react-router-dom';
import {
  BookOpen,
  Calculator,
  ArrowUpRight,
  ClipboardList,
  Columns3,
  CookingPot,
  FileSearch,
  Grid3x3,
  Flame,
  MessageSquareText,
  ScanSearch,
  ShoppingBag,
  Thermometer,
  LineChart,
  Radar,
  Megaphone,
  Share2,
  Sofa,
  Search,
  type LucideIcon,
} from 'lucide-react';

import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import type { Capability } from '@/auth/capabilities';
import { QuotaBadge, ToolsShell, useToolsQuota } from './toolsShared';

interface ToolEntry {
  slug: string;
  title: string;
  description: string;
  icon: LucideIcon;
  badge: string;
  /** Absolute route to link to. Defaults to `/tools/<slug>` for the public tools. */
  to?: string;
  /** Capability the destination route's CapabilityGuard requires; the card is hidden without it. */
  capability?: Capability;
  group?: ToolGroup;
}

type ToolGroup = 'cost' | 'tiles' | 'scans';

const GROUPS: { id: ToolGroup; title: string; lede: string }[] = [
  { id: 'cost', title: 'Sizing & Cost', lede: 'A defensible number for the client conversation, from the few details that matter.' },
  { id: 'tiles', title: 'Tiles', lede: 'From square metres to boxes, and from an empty floor to the last grout line.' },
  { id: 'scans', title: 'Search & Scans', lede: 'Live answers from the catalogue and the open web, with a small free daily allowance.' },
];

const TOOLS: ToolEntry[] = [
  {
    slug: 'product-search',
    group: 'scans',
    title: 'Material Search',
    description:
      'Search the material catalog by name, brand or category and see matching products instantly.',
    icon: ScanSearch,
    badge: 'Free · 2/day',
  },
  {
    slug: 'heat-pump',
    group: 'cost',
    title: 'Heat-Pump Sizer',
    description:
      'Estimate the heat-pump capacity (kW) a space needs — from area, insulation, climate zone, ceiling height and emitter type.',
    icon: Thermometer,
    badge: 'Free · instant',
  },
  {
    slug: 'heating-cost',
    group: 'cost',
    title: 'Heating Cost Comparison',
    description:
      'Compare the annual running cost of six heating methods — oil, gas, A/C, heat pump and fireplaces — for the same home.',
    icon: Flame,
    badge: 'Free · instant',
  },
  {
    slug: 'kitchen-cost',
    group: 'cost',
    title: 'Kitchen Cost Calculator',
    description:
      'Configure a kitchen — run length, cabinet finish, worktop, drawers and mechanisms — and watch the price update as you go.',
    icon: CookingPot,
    badge: 'Free · instant',
  },
  {
    slug: 'interior-design-cost',
    group: 'cost',
    title: 'Interior Design Cost',
    description:
      'See what an interior design project costs to start from, by area, property type and package.',
    icon: Sofa,
    badge: 'Free · instant',
  },
  {
    slug: 'tile-calculator',
    group: 'tiles',
    title: 'Tile Calculator',
    description:
      'Turn m² into tiles, or tiles into m², with the overage your laying pattern needs, and see what they cost.',
    icon: Calculator,
    badge: 'Free · instant',
  },
  {
    slug: 'tile-installation',
    group: 'tiles',
    title: 'Tile Installation Guide',
    description:
      'Enter a room and a tile and watch the floor go down step by step in 3D, with the tiles, spacers, adhesive and grout it needs.',
    icon: Grid3x3,
    badge: 'Free · instant',
  },
  {
    slug: 'price-scan',
    group: 'scans',
    title: 'Price Scan',
    description:
      'Type any product or brand and see live retailer prices from across the web, verified by direct page reads.',
    icon: ShoppingBag,
    badge: 'Free · 2/day',
  },
  {
    slug: 'mention-scan',
    group: 'scans',
    title: 'Mention Scan',
    description:
      'Find recent news, blog and editorial coverage of a brand or product, grouped by outlet.',
    icon: MessageSquareText,
    badge: 'Free · 2/day',
  },
  {
    slug: 'project-plan',
    group: 'cost',
    title: 'Project Plan Estimator',
    description:
      'Pick a renovation type and see the full scope of works, priced — fine-tune the numbers and the total updates live.',
    icon: ClipboardList,
    badge: 'Free · instant',
  },
];

/**
 * Catalog tools — require a signed-in workspace (they hit MIVAA / the product
 * catalog), so they're shown only to authenticated users and link to their own
 * authenticated routes rather than `/tools/<slug>`.
 */
const WORKSPACE_TOOLS: ToolEntry[] = [
  {
    slug: 'recognition',
    to: '/agent-hub?capability=visual-search',
    title: 'Material Recognition',
    description:
      'Attach a photo to the agent and ask what the material is — it finds the closest products in your catalogue, ready to add to a quote.',
    icon: ScanSearch,
    badge: 'Signed in · AI',
  },
  {
    slug: 'installation-guides',
    to: '/guides',
    title: 'Installation Guides',
    description:
      'Upload a supplier\'s installation PDF and step through it in 3D, page by page beside the manual, with every part and step.',
    icon: BookOpen,
    badge: 'Signed in · module',
  },
  {
    slug: 'compare',
    to: '/compare',
    title: 'Material comparison',
    description:
      'Put 2–4 catalog products side by side with property-level diff highlighting. Search and add products right in the tool.',
    icon: Columns3,
    badge: 'Signed in · catalog',
  },
  {
    slug: 'page-watches',
    to: '/monitoring/pages',
    title: 'Page Monitoring',
    description:
      'Watch any non-product page — a supplier price list, a competitor spec sheet — and see exactly what changed between checks.',
    icon: FileSearch,
    badge: 'Signed in · workspace',
  },
  {
    slug: 'signals',
    to: '/signals',
    capability: 'crm.view',
    title: 'Signals',
    description:
      'Watch the market: companies that start hiring for a role, run or adopt a technology, or show buying intent — with hourly alerts.',
    icon: Radar,
    badge: 'Signed in · workspace',
  },
];

/**
 * Agent tools — capabilities that live in the KAI studio (chat + canvas) rather than as a standalone
 * page: the monitors and marketing toolkits. Each card deep-links to `/agent-hub?capability=<id>`,
 * which primes the owning agent + toolkit so the user lands on "here's what you can do". Shown
 * to signed-in users only.
 */
const AGENT_TOOLS: ToolEntry[] = [
  {
    slug: 'price-monitoring', to: '/agent-hub?capability=price-monitoring',
    title: 'Price Monitoring',
    description: 'Track what competitors charge for your products across retailers — start tracking or pull the latest prices from chat.',
    icon: LineChart, badge: 'Studio · agent',
  },
  {
    slug: 'mention-monitoring', to: '/agent-hub?capability=mention-monitoring',
    title: 'Mention Monitoring',
    description: 'Watch news, blogs and LLM answers for your brand or products — summaries and sentiment, on demand.',
    icon: Radar, badge: 'Studio · agent',
  },
  {
    slug: 'email-campaign', to: '/agent-hub?capability=email-campaign',
    title: 'Email Campaigns',
    description: 'Draft a campaign to a CRM audience in chat — the agent composes it and you send from the Email page.',
    icon: Megaphone, badge: 'Studio · agent',
  },
  {
    slug: 'seo-research', to: '/agent-hub?capability=seo-research',
    title: 'SEO research',
    description: 'Keyword research, audits and content — run the SEO toolkit inside the studio.',
    icon: Search, badge: 'Studio · agent',
  },
  {
    slug: 'social-post', to: '/agent-hub?capability=social-post',
    title: 'Social posts',
    description: 'Publish and schedule posts across connected accounts, and read analytics — from chat.',
    icon: Share2, badge: 'Studio · agent',
  },
];

function ToolCard({ tool, index }: { tool: ToolEntry; index: number }) {
  const Icon = tool.icon;
  return (
    <Link to={tool.to ?? `/tools/${tool.slug}`} className="group block h-full">
      <article className="relative flex h-full flex-col overflow-hidden rounded-[1.25rem] border border-border bg-background/70 p-6 transition-all duration-500 hover:-translate-y-1 hover:border-[hsl(var(--site-sand))] hover:bg-background hover:shadow-[0_40px_70px_-45px_rgba(43,31,20,0.5)] md:p-7">
        <div aria-hidden="true" className="site-hairline-top absolute inset-x-0 top-0 h-px opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
        <span aria-hidden="true" className="font-display absolute right-6 top-4 text-5xl tabular-nums text-foreground/[0.07]">
          {String(index + 1).padStart(2, '0')}
        </span>
        <Icon className="h-6 w-6 text-primary" strokeWidth={1.5} />
        <h3 className="font-display mt-8 text-2xl leading-tight">{tool.title}</h3>
        <p className="mt-3 flex-1 text-sm leading-relaxed text-muted-foreground">{tool.description}</p>
        <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
          <span className="site-mono text-muted-foreground">{tool.badge}</span>
          <ArrowUpRight className="h-4 w-4 text-muted-foreground transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
        </div>
      </article>
    </Link>
  );
}

/** lg column span on a 6-column grid so every row fills, whatever the count. */
function spanFor(i: number, n: number) {
  if (n === 1) return 'lg:col-span-6';
  const wide = n % 3 === 2 ? 2 : n % 3 === 1 ? 4 : 0;
  return i < wide ? 'lg:col-span-3' : 'lg:col-span-2';
}

function ToolSection({ n, title, lede, tools }: { n: string; title: string; lede: string; tools: ToolEntry[] }) {
  if (tools.length === 0) return null;
  return (
    <section className="border-t border-border py-14 first:border-t-0 md:py-20">
      <div className="mb-10 grid gap-4 md:grid-cols-[1fr_1.2fr] md:items-end">
        <div>
          <span className="site-eyebrow">{n} / {title}</span>
          <h2 className="mt-4 text-[clamp(1.75rem,3.2vw,2.6rem)] leading-[1.05]">{title}</h2>
        </div>
        <p className="max-w-xl text-muted-foreground md:justify-self-end">{lede}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
        {tools.map((t, i) => (
          <div key={t.slug} className={spanFor(i, tools.length)}>
            <ToolCard tool={t} index={i} />
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ToolsHubPage() {
  const { user, session } = useAuth();
  const { can } = usePermissions();
  const accessToken = session?.access_token ?? null;
  const { quota } = useToolsQuota(accessToken);
  const sections = GROUPS.map((g) => ({ title: g.title, lede: g.lede, tools: TOOLS.filter((t) => t.group === g.id) }));
  if (user) {
    sections.push(
      {
        title: 'Catalog Tools', lede: 'Available in your workspace: these work over your own product catalogue.',
        tools: WORKSPACE_TOOLS.filter((t) => !t.capability || can(t.capability)),
      },
      {
        title: 'Agent Tools', lede: 'Run these inside the studio: the agent does the work and shows the results on the canvas.',
        tools: AGENT_TOOLS,
      },
    );
  }

  return (
    <ToolsShell bare backTo="/" headerRight={<QuotaBadge quota={quota} isAuthenticated={!!user} />}>
      <section className="relative overflow-hidden border-b border-border">
        <div aria-hidden="true" className="site-glow pointer-events-none absolute inset-0" />
        <div aria-hidden="true" className="site-grain pointer-events-none absolute inset-0 opacity-50" />
        <div className="relative mx-auto max-w-[1400px] px-6 pb-16 pt-16 md:px-10 md:pb-24 md:pt-24">
          <span className="site-eyebrow">Calculators &amp; scans</span>
          <h1 className="mt-6 max-w-4xl text-[clamp(2.4rem,5.6vw,4.8rem)] leading-[0.95]">
            Free calculators and scans for the trade
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">
            Quick utilities for sourcing, pricing and specifying. No login needed. The search, the scans and the
            heating and kitchen calculators also run inside the KAI assistant.
          </p>
          <div className="mt-10 flex flex-wrap gap-2">
            {['No account needed', 'Calculators run in your browser', 'Scans: 2 a day free'].map((chip) => (
              <span key={chip} className="site-mono rounded-full border border-foreground/15 bg-background/70 px-4 py-2 text-muted-foreground">
                {chip}
              </span>
            ))}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1400px] px-6 md:px-10">
        {sections.map((sec, i) => (
          <ToolSection key={sec.title} n={String(i + 1).padStart(2, '0')} title={sec.title} lede={sec.lede} tools={sec.tools} />
        ))}
      </div>

      {!user && (
        <section className="bg-foreground text-background">
          <div className="mx-auto flex max-w-[1400px] flex-col gap-8 px-6 py-16 md:flex-row md:items-end md:justify-between md:px-10 md:py-20">
            <div>
              <span className="site-mono text-background/60">Take it further</span>
              <h2 className="mt-4 max-w-2xl text-[clamp(1.75rem,3.2vw,2.6rem)] leading-[1.05]">
                Carry an estimate straight into a real quote
              </h2>
            </div>
            <Link
              to="/auth?mode=signup&redirect=/tools"
              className="inline-flex w-fit items-center gap-2 rounded-full bg-background px-6 py-3 text-sm text-foreground transition-opacity hover:opacity-90"
            >
              Create free account
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      )}
    </ToolsShell>
  );
}
