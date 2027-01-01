/** The per-website SEO sections: ONE declaration, read by the dashboard that renders it. */
import {
  Clock, Eye, FileBarChart, FileText, Gauge, KeyRound, Layers, LayoutDashboard, LineChart, Palette, Radar, Search, Sparkles, Spline,
  Swords, Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { HubSectionGroup } from '@/components/core/hub/HubSectionTabs';

export type SeoSectionId =
  | 'overview' | 'brand' | 'families' | 'gsc' | 'keywords' | 'analytics'
  | 'ai' | 'authority' | 'competitors'
  | 'articles' | 'health' | 'reports';

export type SeoGroupId = 'search' | 'audience' | 'visibility' | 'content' | 'technical' | 'activity';

export interface SeoView {
  value: string;
  label: string;
}

export interface SeoSection {
  /** The `?section=` key — the external contract. Labels are free to change; this is not. */
  value: SeoSectionId;
  label: string;
  icon: LucideIcon;
  group?: SeoGroupId;
  /** The pane opened when `?section=` is absent. Exactly one section carries it. */
  landing?: boolean;
  /** `&view=` tabs inside the section, rendered as a strip. The first is the default. */
  views?: readonly SeoView[];
}

export const SEO_SECTION_GROUPS = {
  search: 'Search',
  audience: 'Audience',
  visibility: 'Visibility',
  content: 'Content',
  technical: 'Technical',
  activity: 'Activity',
} as const;

export const AI_CITATIONS_VIEWS = [
  { value: 'overview', label: '1. Where you stand' },
  { value: 'asked', label: '2. What we ask' },
  { value: 'discover', label: '3. Find questions' },
  { value: 'pages', label: '4. Put them on pages' },
  { value: 'beyond', label: '5. Beyond the chat' },
] as const;
export type AiCitationsView = typeof AI_CITATIONS_VIEWS[number]['value'];

export const SEO_SECTIONS: readonly SeoSection[] = [
  { value: 'overview', label: 'Overview', icon: LayoutDashboard, landing: true },
  { value: 'brand', label: 'Brand', icon: Palette },

  {
    value: 'families', label: 'Page Families', icon: Layers, group: 'search',
    views: [{ value: 'report', label: 'Report' }, { value: 'rules', label: 'Families' }],
  },
  {
    value: 'gsc', label: 'Search performance', icon: LineChart, group: 'search',
    views: [
      { value: 'queries', label: 'Queries' }, { value: 'positions', label: 'Positions' },
      { value: 'indexing', label: 'Indexing' }, { value: 'cannibalisation', label: 'Cannibalisation' },
    ],
  },
  {
    value: 'keywords', label: 'Keywords', icon: KeyRound, group: 'search',
    views: [
      { value: 'tracked', label: 'Tracked' },
      { value: 'serp', label: 'SERP features' },
      { value: 'research', label: 'Research' },
      { value: 'maps', label: 'Google Maps' },
    ],
  },

  {
    value: 'analytics', label: 'Audience', icon: Spline, group: 'audience',
    views: [
      { value: 'overview', label: 'Overview' },
      { value: 'pages', label: 'Pages' },
      { value: 'geo', label: 'Geography' },
      { value: 'tech', label: 'Devices & Events' },
      { value: 'commerce', label: 'Products & Ads' },
      { value: 'funnel', label: 'Funnel' },
      { value: 'retention', label: 'Retention' },
    ],
  },

  { value: 'ai', label: 'AI Citations', icon: Sparkles, group: 'visibility', views: AI_CITATIONS_VIEWS },
  {
    value: 'authority', label: 'Authority', icon: Radar, group: 'visibility',
    views: [{ value: 'summary', label: 'Backlinks & Authority' }, { value: 'prospects', label: 'Link Prospects' }, { value: 'history', label: 'Audit history' }],
  },
  {
    value: 'competitors', label: 'Competitors', icon: Swords, group: 'visibility',
    views: [{ value: 'domains', label: 'Competitors' }, { value: 'gap', label: 'Keyword Gap' }],
  },

  { value: 'articles', label: 'Articles', icon: FileText, group: 'content' },

  {
    value: 'health', label: 'Site Health', icon: Gauge, group: 'technical',
    views: [
      { value: 'crawl', label: 'Site Crawl' },
      { value: 'pages', label: 'Pages' },
      { value: 'links', label: 'Internal Links' },
      { value: 'homepage', label: 'Page Health' },
      { value: 'llms', label: 'llms.txt' },
      { value: 'indexnow', label: 'IndexNow' },
    ],
  },

  {
    value: 'reports', label: 'Reports', icon: FileBarChart, group: 'activity',
    views: [{ value: 'reports', label: 'Reports' }, { value: 'runs', label: 'Toolkit Runs' }, { value: 'schedules', label: 'Schedules' }],
  },
];

export const DEFAULT_SEO_SECTION: SeoSectionId = 'overview';

/** Every `?section=` id that existed before the 10-section rail (#475), and where it lives now. Old links must keep landing. */
export const LEGACY_SECTION_ALIASES: Readonly<Record<string, SeoTarget>> = {
  cannibalisation: { section: 'gsc', view: 'cannibalisation' },
  ranks: { section: 'keywords', view: 'tracked' },
  'serp-features': { section: 'keywords', view: 'serp' },
  research: { section: 'keywords', view: 'research' },
  'analytics-pages': { section: 'analytics', view: 'pages' },
  'analytics-geo': { section: 'analytics', view: 'geo' },
  'analytics-tech': { section: 'analytics', view: 'tech' },
  'analytics-commerce': { section: 'analytics', view: 'commerce' },
  'analytics-funnel': { section: 'analytics', view: 'funnel' },
  'analytics-retention': { section: 'analytics', view: 'retention' },
  rankings: { section: 'authority', view: 'summary' },
  domains: { section: 'authority', view: 'history' },
  'articles/brand': { section: 'brand', view: null },
  crawl: { section: 'health', view: 'crawl' },
  llms: { section: 'health', view: 'llms' },
  runs: { section: 'reports', view: 'runs' },
};

const BY_ID = new Map<string, SeoSection>(SEO_SECTIONS.map((s) => [s.value, s]));

export interface SeoTarget {
  section: SeoSectionId;
  /** Null for a section with no views. */
  view: string | null;
}

/** The pane to render for `?section=&view=`. Accepts a legacy id, and a `section/view` pair in `section`. */
export function resolveSeoTarget(rawSection: string | null | undefined, rawView?: string | null): SeoTarget {
  let sectionId = rawSection ?? '';
  let viewId = rawView ?? null;
  if (sectionId.includes('/')) [sectionId, viewId] = sectionId.split('/', 2);
  const legacy = LEGACY_SECTION_ALIASES[sectionId] ?? LEGACY_SECTION_ALIASES[`${sectionId}/${viewId}`];
  if (legacy) return legacy;
  const section = BY_ID.get(sectionId) ?? BY_ID.get(DEFAULT_SEO_SECTION)!;
  if (!section.views?.length) return { section: section.value, view: null };
  const view = section.views.find((v) => v.value === viewId) ?? section.views[0];
  return { section: section.value, view: view.value };
}

export function seoSectionViews(section: SeoSectionId): readonly SeoView[] {
  return BY_ID.get(section)?.views ?? [];
}

const GROUP_ICONS: Record<SeoGroupId, LucideIcon> = {
  search: Search, audience: Users, visibility: Eye, content: FileText, technical: Gauge, activity: Clock,
};

/**
 * The page's tabs: one per group, its sections in the strip below. A group holding a single
 * section opens that section's views there instead, as `section/view`, so no third strip is needed.
 */
export function seoSectionTabs(): HubSectionGroup[] {
  const tabs: HubSectionGroup[] = SEO_SECTIONS.filter((s) => !s.group)
    .map((s) => ({ items: [{ id: s.value, label: s.label, icon: s.icon }] }));
  for (const group of Object.keys(SEO_SECTION_GROUPS) as SeoGroupId[]) {
    const sections = SEO_SECTIONS.filter((s) => s.group === group);
    tabs.push({
      label: SEO_SECTION_GROUPS[group],
      icon: GROUP_ICONS[group],
      items: sectionOwnsTab(sections[0].value) && sections[0].views
        ? sections[0].views.map((v) => ({ id: `${sections[0].value}/${v.value}`, label: v.label }))
        : sections.map((s) => ({ id: s.value, label: s.label, icon: s.icon })),
    });
  }
  return tabs;
}

/** True when a section is alone in its group, so its views already are the strip below the tabs. */
export function sectionOwnsTab(id: SeoSectionId): boolean {
  const group = BY_ID.get(id)?.group;
  return !!group && SEO_SECTIONS.filter((s) => s.group === group).length === 1;
}

/** The entry of `seoSectionTabs()` a target lights up. */
export function activeSeoTabId({ section, view }: SeoTarget): string {
  return sectionOwnsTab(section) && view ? `${section}/${view}` : section;
}
