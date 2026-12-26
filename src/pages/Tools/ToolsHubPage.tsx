/** Public tools hub (/tools), outside <AuthGuard>. A new entry in TOOLS surfaces another tool. */

import { Link } from 'react-router-dom';
import {
  BookOpen,
  Calculator,
  ArrowUpRight,
  Check,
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
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { HubIconTile } from '@/components/core/hub';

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
    title: 'Material Comparison',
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
    title: 'SEO Research',
    description: 'Keyword research, audits and content — run the SEO toolkit inside the studio.',
    icon: Search, badge: 'Studio · agent',
  },
  {
    slug: 'social-post', to: '/agent-hub?capability=social-post',
    title: 'Social Posts',
    description: 'Publish and schedule posts across connected accounts, and read analytics — from chat.',
    icon: Share2, badge: 'Studio · agent',
  },
];

function ToolCard({ tool }: { tool: ToolEntry }) {
  return (
    <Link to={tool.to ?? `/tools/${tool.slug}`} className="group flex h-full items-start gap-4 rounded-[var(--radius-panel)] border border-hairline bg-card p-5 transition-colors hover:border-[hsl(var(--accent-text))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <HubIconTile icon={tool.icon} />
      <span className="flex min-w-0 flex-1 flex-col self-stretch">
        <span className="flex items-start justify-between gap-2">
          <h3 className="text-lg font-medium leading-tight group-hover:text-[hsl(var(--accent-text))]">{tool.title}</h3>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </span>
        <span className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">{tool.description}</span>
        <span className="mt-3 text-sm">{tool.badge}</span>
      </span>
    </Link>
  );
}

function ToolSection({ title, lede, tools }: { title: string; lede: string; tools: ToolEntry[] }) {
  if (tools.length === 0) return null;
  return (
    <section>
      <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">{title}</h2>
      <p className="mt-1.5 max-w-2xl text-base text-muted-foreground">{lede}</p>
      <div className="mt-4 grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(24rem,100%),1fr))]">
        {tools.map((t) => <ToolCard key={t.slug} tool={t} />)}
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
      <div className="mx-auto max-w-[1380px] space-y-11 px-4 py-8 sm:px-6">
        <header>
          <h1 className="max-w-3xl text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">Free calculators and scans for the trade</h1>
          <p className="mt-3 max-w-[42em] text-base text-muted-foreground">
            Quick utilities for sourcing, pricing and specifying. No login needed. The search, the scans and the
            heating and kitchen calculators also run inside the KAI assistant.
          </p>
          <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
            {['No account needed', 'Calculators run in your browser', 'Scans: 2 a day free'].map((fact) => (
              <li key={fact} className="flex items-center gap-2"><Check className="h-4 w-4 text-primary" aria-hidden="true" />{fact}</li>
            ))}
          </ul>
        </header>
        {sections.map((sec) => <ToolSection key={sec.title} title={sec.title} lede={sec.lede} tools={sec.tools} />)}
        {!user && (
          <section className="flex flex-wrap items-center justify-between gap-5 border-t border-hairline pt-8">
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Carry an estimate straight into a real quote</h2>
            <Button asChild>
              <Link to="/auth?mode=signup&redirect=/tools"><UserPlus className="h-4 w-4" /> Create free account</Link>
            </Button>
          </section>
        )}
      </div>
    </ToolsShell>
  );
}
